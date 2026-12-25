import SwiftUI

// MARK: - What the guide says

/// Three steps for each place where ComfyUI can run. The long versions are documents of their own.
struct ConnectionGuide {
    /// The place that was looked at last. The first page opens the guide at the one that was chosen there.
    static let placeKey = "guide.place"

    enum Place: String, CaseIterable {
        case local, tailscale, cloud

        var glyph: PortalGlyph {
            switch self {
            case .local: .server
            case .tailscale: .shield
            case .cloud: .globe
            }
        }

        var question: String {
            switch self {
            case .local: "On this Wi-Fi"
            case .tailscale: "At home, while I’m away"
            case .cloud: "On a cloud machine"
            }
        }

        var hint: String {
            switch self {
            case .local: "Use the address of the computer"
            case .tailscale: "Reach it through Tailscale"
            case .cloud: "RunPod or a host of your own"
            }
        }
    }

    /// Something to type on the computer.
    struct Command: Identifiable {
        /// The system it is for, when they differ.
        var system: String?
        let line: String
        var id: String { line }
    }

    struct Step: Identifiable {
        let id: Int
        let title: String
        let text: String
        var commands: [Command] = []
        /// What the address looks like.
        var example: String?
    }

    struct More: Identifiable {
        let topic: String
        let title: String
        var id: String { topic }
    }

    static let start = "python main.py --listen 0.0.0.0 --port 8188"
    static let tailscale = URL(string: "https://tailscale.com/download")!
    let isChinese: Bool

    private func say(_ english: String, _ chinese: String) -> String { isChinese ? chinese : english }

    var title: String { say("Connection Guide", "连接指南") }
    var addServer: String { say("Add Server", "添加服务器") }
    var copy: String { say("Copy Command", "复制命令") }
    var example: String { say("Example", "示例") }
    var getTailscale: String { say("Get Tailscale", "获取 Tailscale") }
    var intro: String { say("Show Introduction", "再看一遍介绍") }

    func name(of place: Place) -> String {
        switch place {
        case .local: say("Wi-Fi", "同一 Wi-Fi")
        case .tailscale: "Tailscale"
        case .cloud: say("Cloud", "云机器")
        }
    }

    func more(for place: Place) -> [More] {
        switch place {
        case .local: [More(topic: "Local", title: say("Detailed Guide", "详细指南"))]
        case .tailscale: []
        case .cloud: [
            More(topic: "RunPod", title: say("RunPod Guide", "RunPod 指南")),
            More(topic: "Remote", title: say("Your Own Host", "自己的主机"))
        ]
        }
    }

    func steps(for place: Place) -> [Step] {
        let start = Command(line: Self.start)
        switch place {
        case .local: return [
            Step(
                id: 1, title: say("Start ComfyUI", "启动 ComfyUI"),
                text: say(
                    "Run this in the ComfyUI folder. In ComfyUI Desktop, set the host to 0.0.0.0 in its server settings instead.",
                    "在 ComfyUI 目录运行下面的命令。ComfyUI 桌面版改为在服务器设置里把主机设为 0.0.0.0。"
                ),
                commands: [start]
            ),
            Step(
                id: 2, title: say("Find the computer’s address", "查看电脑地址"),
                text: say("Run the command for its system.", "按电脑系统运行对应命令。"),
                commands: [
                    Command(system: "Windows", line: "ipconfig"),
                    Command(system: "macOS", line: "ipconfig getifaddr en0"),
                    Command(system: "Linux", line: "hostname -I")
                ]
            ),
            Step(
                id: 3, title: say("Add the server", "添加服务器"),
                text: say(
                    "Stay on the same Wi-Fi and allow local network access when asked. No answer? Open port 8188 in the computer’s firewall.",
                    "手机连同一个 Wi-Fi，弹出提示时允许访问本地网络。连不上时，在电脑防火墙中放行 8188 端口。"
                ),
                example: "192.168.1.20:8188"
            )
        ]
        case .tailscale: return [
            Step(
                id: 1, title: say("Install Tailscale on both", "两端都装 Tailscale"),
                text: say(
                    "Sign in with the same account on the computer and on this device.", "在电脑和这台设备上登录同一个账号。"
                )
            ),
            Step(
                id: 2, title: say("Start ComfyUI", "启动 ComfyUI"),
                text: say(
                    "Run the first command in the ComfyUI folder. The second one shows the address of the computer.",
                    "在 ComfyUI 目录运行第一条命令。第二条显示电脑的 Tailscale 地址。"
                ),
                commands: [start, Command(line: "tailscale ip -4")]
            ),
            Step(
                id: 3, title: say("Add the server", "添加服务器"),
                text: say("Keep Tailscale on while you use the app.", "使用时保持 Tailscale 开启。"),
                example: "100.101.102.103:8188"
            )
        ]
        case .cloud: return [
            Step(
                id: 1, title: say("Start ComfyUI", "启动 ComfyUI"),
                text: say(
                    "On RunPod, choose a ComfyUI template with HTTP port 8188. On another host, run this command.",
                    "RunPod 选择带 HTTP 端口 8188 的 ComfyUI 模板。其他主机运行下面的命令。"
                ),
                commands: [start]
            ),
            Step(
                id: 2, title: say("Protect the address", "保护地址"),
                text: say(
                    "Anyone who knows an open address can use your machine. Put HTTPS and a token in front of it.",
                    "任何人拿到公开地址都能使用你的机器。请在前面加上 HTTPS 和令牌验证。"
                )
            ),
            Step(
                id: 3, title: say("Add the server", "添加服务器"),
                text: say(
                    "Copy the HTTPS address, on RunPod from Connect. Add the token if there is one.",
                    "复制 HTTPS 地址，RunPod 在 Connect 页面。有令牌时一并填写。"
                ),
                example: "https://abc123-8188.proxy.runpod.net"
            )
        ]
        }
    }
}

// MARK: - The page

struct ConnectionGuideView: View {
    let open: (SettingsView.Destination) -> Void
    /// The first page of its own sheet closes it. The way out stays at the far right.
    var onClose: (() -> Void)?
    @AppStorage(PortalDocsStore.languageKey) private var language = "en"
    @AppStorage(ConnectionGuide.placeKey) private var place = ConnectionGuide.Place.local
    @State private var showsIntro = false
    /// The steps that are there when the page opens stand still.
    @State private var hasTurned = false

    var body: some View {
        let guide = ConnectionGuide(isChinese: language == "zh")
        let more = guide.more(for: place)
        PortalPage(guide.title) {
            PortalChips(
                selection: Binding(get: { place }, set: { hasTurned = true; place = $0 }),
                choices: ConnectionGuide.Place.allCases.map { .init(value: $0, title: guide.name(of: $0)) }
            )
            .padding(.bottom, PortalSpacing.xs)
            .padding(.horizontal, PortalSpacing.xl)
            .portalPageFull()
            VStack(alignment: .leading, spacing: 0) {
                let steps = guide.steps(for: place)
                ForEach(steps) { step in
                    GuideStep(step: step, guide: guide, isLast: step.id == steps.count, rises: hasTurned)
                }
            }
            .id("\(place)-\(language)")
            .transition(.identity)
            .accessibilityIdentifier("guide.scroll")
            VStack(spacing: 0) {
                if place == .tailscale {
                    Link(destination: ConnectionGuide.tailscale) {
                        PortalListRow(glyph: .download, title: guide.getTailscale) {
                            PortalIcon(.arrowUpRight, size: .sm, color: PortalTheme.ink3)
                        }
                    }
                }
                ForEach(more) { document in
                    Button { open(.document(topic: document.topic, title: document.title)) } label: {
                        PortalListRow(glyph: .book, title: document.title, hasLine: document.id != more.first?.id)
                    }
                    .accessibilityIdentifier("guide.details.\(document.topic)")
                }
                Button { showsIntro = true } label: {
                    PortalListRow(glyph: .play, title: guide.intro, hasLine: true)
                }
                .accessibilityIdentifier("guide.intro")
            }
            .buttonStyle(PortalRowHighlightStyle())
            .padding(.top, PortalSpacing.xs)
        } foot: {
            PortalButton(title: guide.addServer, icon: .plus) { open(.server(nil)) }
                .accessibilityIdentifier("guide.createWorkspace")
        }
        .toolbar {
            DocumentLanguageMenu(language: $language, entry: more.first.flatMap { PortalDocsStore.entry(topic: $0.topic, lang: language) })
            if let onClose { PortalSheetClose(identifier: "guide.close", action: onClose) }
        }
        .fullScreenCover(isPresented: $showsIntro) { IntroView(isReplay: true) { showsIntro = false } }
    }
}

/// Its number, what to do, and a line down to the next one.
private struct GuideStep: View {
    let step: ConnectionGuide.Step
    let guide: ConnectionGuide
    let isLast: Bool
    let rises: Bool
    @State private var hasArrived = false
    @ScaledMetric(relativeTo: .footnote) private var badge: CGFloat = 26
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        let isUp = hasArrived || !rises
        HStack(alignment: .top, spacing: 14) {
            if !typeSize.isAccessibilitySize {
                Text(verbatim: "\(step.id)")
                    .portalFont(.footnote, weight: .semibold)
                    .monospacedDigit()
                    .foregroundStyle(PortalTheme.ink)
                    .frame(width: badge, height: badge)
                    .background(PortalTheme.fillStrong, in: Circle())
                    .frame(maxHeight: .infinity, alignment: .top)
                    .background(alignment: .top) {
                        if !isLast {
                            Capsule().fill(PortalTheme.line).frame(width: 1.5).padding(.top, badge + 6).padding(.bottom, 6)
                        }
                    }
            }
            words
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, step.id == 1 ? PortalSpacing.sm : 0)
        .padding(.horizontal, PortalSpacing.xl)
        .opacity(isUp ? 1 : 0)
        .offset(y: isUp || reduceMotion ? 0 : PortalSpacing.md)
        .onAppear {
            withAnimation(PortalMotion.rise.animation(reduceMotion)?.delay(Double(step.id - 1) * 0.05)) { hasArrived = true }
        }
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(verbatim: typeSize.isAccessibilitySize ? "\(step.id). \(step.title)" : step.title)
                    .portalFont(.callout, weight: .semibold)
                    .foregroundStyle(PortalTheme.ink)
                    .accessibilityAddTraits(.isHeader)
                Text(verbatim: step.text)
                    .portalFont(.subheadline)
                    .lineSpacing(3)
                    .foregroundStyle(PortalTheme.ink2)
            }
            .fixedSize(horizontal: false, vertical: true)
            ForEach(step.commands) { command in
                PortalCodeBlock(code: command.line, copyLabel: guide.copy, caption: command.system, wraps: true)
            }
            if let example = step.example {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: guide.example).portalFont(.footnote).foregroundStyle(PortalTheme.ink2)
                    Text(verbatim: example)
                        .portalFont(.mono)
                        .foregroundStyle(PortalTheme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.top, 3)
        .padding(.bottom, isLast ? PortalSpacing.sm : PortalSpacing.xl)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The guide on its own, before there is a server.
struct ConnectionGuideSheet: View {
    let onClose: () -> Void
    @State private var path: [SettingsView.Destination] = []

    var body: some View {
        NavigationStack(path: $path) {
            ConnectionGuideView(open: { path.append($0) }, onClose: onClose)
                .navigationDestination(for: SettingsView.Destination.self) { page in
                    if case .document(let topic, let title) = page {
                        DocumentPage(topic: topic, title: title)
                    } else {
                        ServerForm(workspaceID: nil) { _ in onClose() }.toolbar { close }
                    }
                }
        }
        .portalSheet()
    }

    private var close: PortalSheetClose { PortalSheetClose(identifier: "guide.close", action: onClose) }
}
