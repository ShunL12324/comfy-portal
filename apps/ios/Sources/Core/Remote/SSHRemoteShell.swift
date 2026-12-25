import CryptoKit
import Foundation
import NIOCore
import NIOPosix
import NIOSSH

/// SSH over Apple's swift-nio-ssh: key or password login, a pinned host key, one exec channel per command.
/// A connection stays open for a minute after its last command: tools come in bursts, and some machines lock an
/// account that signs in over and over.
struct SSHRemoteShell: RemoteShell {
    static let outputLimit = 8 * 1024 * 1024
    static let connectTimeout: TimeInterval = 15

    func run(
        _ command: String, stdin: Data, on endpoint: RemoteEndpoint,
        credentials: RemoteCredentials, timeout: TimeInterval
    ) async throws -> RemoteResult {
        if let open = await SSHConnections.shared.take(endpoint) {
            // iOS drops sockets in the background without telling. Nothing has run yet, so a new login is safe.
            if let session = try? await Self.session(on: open.channel, timeout: 4) {
                return try await finish(open, session: session, command: command, stdin: stdin, timeout: timeout)
            }
            open.channel.close(promise: nil)
            await SSHConnections.shared.release(open)
            try Task.checkCancellation()
        }
        let hostKey = HostKeyDelegate(pinned: endpoint.hostKey)
        let login = LoginDelegate(user: endpoint.user, credentials: credentials)
        let channel: Channel
        do {
            channel = try await ClientBootstrap(group: MultiThreadedEventLoopGroup.singleton)
                .connectTimeout(.seconds(Int64(Self.connectTimeout)))
                .channelOption(ChannelOptions.socketOption(.so_keepalive), value: 1)
                .channelInitializer { channel in
                    channel.eventLoop.makeCompletedFuture {
                        try channel.pipeline.syncOperations.addHandler(NIOSSHHandler(
                            role: .client(.init(userAuthDelegate: login, serverAuthDelegate: hostKey)),
                            allocator: channel.allocator, inboundChildChannelInitializer: nil
                        ))
                    }
                }
                .connect(host: endpoint.host, port: endpoint.port).get()
        } catch {
            throw RemoteShellError.unreachable("\(endpoint.host):\(endpoint.port) didn’t answer.")
        }
        let session: Session
        do {
            session = try await withTaskCancellationHandler {
                try await Self.session(on: channel, timeout: Self.connectTimeout)
            } onCancel: { channel.close(promise: nil) }
        } catch {
            channel.close(promise: nil)
            try Task.checkCancellation()
            if hostKey.mismatch { throw RemoteShellError.hostKeyChanged(endpoint.host) }
            if login.exhausted { throw RemoteShellError.denied(endpoint.label) }
            throw (error as? RemoteShellError) ?? RemoteShellError.unreachable("the SSH handshake failed.")
        }
        let connection = SSHConnection(channel: channel, label: endpoint.label, hostKey: hostKey.presented)
        await SSHConnections.shared.keep(connection)
        return try await finish(connection, session: session, command: command, stdin: stdin, timeout: timeout)
    }

    private struct Session {
        let channel: Channel
        let collector: Collector
    }

    /// Opens an exec channel, which only works after login. A silent machine fails after `timeout`.
    private static func session(on channel: Channel, timeout: TimeInterval) async throws -> Session {
        let collector = Collector(done: channel.eventLoop.makePromise(of: RemoteResult.self), limit: outputLimit)
        let opened = channel.eventLoop.makePromise(of: Channel.self)
        let deadline = channel.eventLoop.scheduleTask(in: .milliseconds(Int64(timeout * 1000))) {
            opened.fail(RemoteShellError.unreachable("login timed out."))
        }
        defer { deadline.cancel() }
        channel.closeFuture.whenComplete { _ in opened.fail(RemoteShellError.closed) }
        let request = channel.eventLoop.makePromise(of: Channel.self)
        request.futureResult.cascade(to: opened)
        channel.pipeline.handler(type: NIOSSHHandler.self).whenComplete { result in
            switch result {
            case .success(let ssh):
                ssh.createChannel(request, channelType: .session) { child, _ in
                    child.setOption(ChannelOptions.allowRemoteHalfClosure, value: true).flatMap {
                        child.pipeline.addHandler(collector)
                    }
                }
            case .failure(let error): request.fail(error)
            }
        }
        do {
            return Session(channel: try await opened.futureResult.get(), collector: collector)
        } catch {
            collector.abandon(error)
            throw error
        }
    }

    private func finish(
        _ connection: SSHConnection, session: Session, command: String, stdin: Data, timeout: TimeInterval
    ) async throws -> RemoteResult {
        do {
            let result = try await Self.exec(session, command: command, stdin: stdin, timeout: timeout)
            await SSHConnections.shared.release(connection)
            return RemoteResult(stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode,
                                timedOut: result.timedOut, truncated: result.truncated, hostKey: connection.hostKey)
        } catch {
            await SSHConnections.shared.release(connection)
            throw error
        }
    }

    private static func exec(_ session: Session, command: String, stdin: Data, timeout: TimeInterval) async throws -> RemoteResult {
        let channel = session.channel, collector = session.collector
        let limit = channel.eventLoop.scheduleTask(in: .milliseconds(Int64(timeout * 1000))) { collector.finish(timedOut: true) }
        defer { limit.cancel() }
        return try await withTaskCancellationHandler {
            channel.triggerUserOutboundEvent(
                SSHChannelRequestEvent.ExecRequest(command: command, wantReply: true), promise: nil
            )
            // Written in the background: a command may finish without reading all of its input.
            let feed = Task {
                var offset = 0
                while offset < stdin.count {
                    let end = min(offset + 64 * 1024, stdin.count)
                    let chunk = ByteBuffer(bytes: stdin[(stdin.startIndex + offset)..<(stdin.startIndex + end)])
                    try await channel.writeAndFlush(SSHChannelData(type: .channel, data: .byteBuffer(chunk))).get()
                    offset = end
                }
                try await channel.close(mode: .output).get()
            }
            defer { feed.cancel() }
            let result = try await collector.done.futureResult.get()
            try Task.checkCancellation()
            return result
        } onCancel: {
            // The machine confirms a close only when the command ends, so nobody waits for that.
            collector.abandon(CancellationError())
            channel.close(promise: nil)
        }
    }
}

private final class SSHConnection: @unchecked Sendable {
    let channel: Channel
    let label: String
    let hostKey: String?
    /// Both belong to `SSHConnections`.
    fileprivate var users = 1
    fileprivate var idle: Task<Void, Never>?

    init(channel: Channel, label: String, hostKey: String?) {
        self.channel = channel
        self.label = label
        self.hostKey = hostKey
    }
}

private actor SSHConnections {
    static let shared = SSHConnections()
    private var open: [String: SSHConnection] = [:]

    /// A live connection to the same account whose host key is still the one the endpoint trusts.
    func take(_ endpoint: RemoteEndpoint) -> SSHConnection? {
        guard let connection = open[endpoint.label], connection.channel.isActive,
              endpoint.hostKey == nil || endpoint.hostKey == connection.hostKey else { return nil }
        connection.idle?.cancel()
        connection.users += 1
        return connection
    }

    func keep(_ connection: SSHConnection) { open[connection.label] = connection }

    func release(_ connection: SSHConnection) {
        connection.users -= 1
        if !connection.channel.isActive, open[connection.label] === connection { open[connection.label] = nil }
        guard connection.users == 0 else { return }
        connection.idle = Task {
            try? await Task.sleep(for: .seconds(60))
            if !Task.isCancelled { self.close(connection) }
        }
    }

    private func close(_ connection: SSHConnection) {
        guard connection.users == 0 else { return }
        if open[connection.label] === connection { open[connection.label] = nil }
        connection.channel.close(promise: nil)
    }
}

/// Offers every key, then the password, once each.
private final class LoginDelegate: NIOSSHClientUserAuthenticationDelegate, @unchecked Sendable {
    private let user: String
    private var offers: [NIOSSHUserAuthenticationOffer.Offer]
    private(set) var exhausted = false

    init(user: String, credentials: RemoteCredentials) {
        self.user = user
        offers = credentials.keys.compactMap(\.nioKey).map { .privateKey(.init(privateKey: $0)) }
        if let password = credentials.password { offers.append(.password(.init(password: password))) }
    }

    func nextAuthenticationType(
        availableMethods: NIOSSHAvailableUserAuthenticationMethods,
        nextChallengePromise: EventLoopPromise<NIOSSHUserAuthenticationOffer?>
    ) {
        while !offers.isEmpty {
            let offer = offers.removeFirst()
            switch offer {
            case .privateKey where !availableMethods.contains(.publicKey): continue
            case .password where !availableMethods.contains(.password): continue
            default: break
            }
            return nextChallengePromise.succeed(.init(username: user, serviceName: "", offer: offer))
        }
        exhausted = true
        nextChallengePromise.fail(RemoteShellError.denied(user))
    }
}

private final class HostKeyDelegate: NIOSSHClientServerAuthenticationDelegate, @unchecked Sendable {
    private let pinned: String?
    private(set) var presented: String?
    private(set) var mismatch = false

    init(pinned: String?) { self.pinned = pinned }

    func validateHostKey(hostKey: NIOSSHPublicKey, validationCompletePromise: EventLoopPromise<Void>) {
        let key = String(openSSHPublicKey: hostKey)
        presented = key
        guard pinned == nil || pinned == key else {
            mismatch = true
            return validationCompletePromise.fail(RemoteShellError.hostKeyChanged(""))
        }
        validationCompletePromise.succeed(())
    }
}

/// Used on its channel’s event loop only.
private final class Collector: ChannelInboundHandler, @unchecked Sendable {
    typealias InboundIn = SSHChannelData

    let done: EventLoopPromise<RemoteResult>
    private let limit: Int
    private var result = RemoteResult()
    private var settled = false
    private var context: ChannelHandlerContext?

    init(done: EventLoopPromise<RemoteResult>, limit: Int) {
        self.done = done
        self.limit = limit
    }

    func handlerAdded(context: ChannelHandlerContext) { self.context = context }
    func handlerRemoved(context: ChannelHandlerContext) { self.context = nil }

    func channelRead(context: ChannelHandlerContext, data: NIOAny) {
        let message = unwrapInboundIn(data)
        guard !settled, case .byteBuffer(let buffer) = message.data else { return }
        if message.type == .stdErr { result.stderr.append(contentsOf: buffer.readableBytesView) }
        else { result.stdout.append(contentsOf: buffer.readableBytesView) }
        if result.stdout.count + result.stderr.count > limit {
            result.truncated = true
            finish()
        }
    }

    func userInboundEventTriggered(context: ChannelHandlerContext, event: Any) {
        switch event {
        case let status as SSHChannelRequestEvent.ExitStatus: result.exitCode = status.exitStatus
        case is ChannelFailureEvent: abandon(RemoteShellError.unreachable("the machine refused to run commands."))
        default: context.fireUserInboundEventTriggered(event)
        }
    }

    func channelInactive(context: ChannelHandlerContext) {
        finish()
        context.fireChannelInactive()
    }

    func errorCaught(context: ChannelHandlerContext, error: Error) { context.close(promise: nil) }

    /// Runs on the event loop.
    func finish(timedOut: Bool = false) {
        guard !settled else { return }
        settled = true
        result.timedOut = timedOut
        done.succeed(result)
        context?.close(promise: nil)
    }

    func abandon(_ error: Error) {
        done.futureResult.eventLoop.execute { [self] in
            guard !settled else { return }
            settled = true
            done.fail(error)
        }
    }
}

private extension SSHPrivateKey {
    var nioKey: NIOSSHPrivateKey? {
        switch self {
        case .ed25519(let raw): (try? Curve25519.Signing.PrivateKey(rawRepresentation: raw)).map { NIOSSHPrivateKey(ed25519Key: $0) }
        case .p256(let raw): (try? P256.Signing.PrivateKey(rawRepresentation: raw)).map { NIOSSHPrivateKey(p256Key: $0) }
        case .p384(let raw): (try? P384.Signing.PrivateKey(rawRepresentation: raw)).map { NIOSSHPrivateKey(p384Key: $0) }
        case .p521(let raw): (try? P521.Signing.PrivateKey(rawRepresentation: raw)).map { NIOSSHPrivateKey(p521Key: $0) }
        }
    }
}
