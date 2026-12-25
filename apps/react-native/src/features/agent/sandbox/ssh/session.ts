import type { Client, ClientChannel, ConnectConfig, PasswordAuthMethod, PublicKeyAuthMethod } from 'ssh2';
import type { Duplex } from 'readable-stream';
import { checkHost, describeHostKey, hostLine } from './known-hosts';
import { openSocket } from './transport';
import './buffer-internals';
import './node-globals';

/**
 * SSH sessions for the agent's shell, on ssh2 (pure JavaScript) over a TCP
 * socket. Node's core modules come from src/shims/node-ssh2 on a device.
 */

// The client alone: ssh2's index also loads its server and HTTP agents.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const SshClient = require('ssh2/lib/client.js') as new () => Client;

export interface Endpoint {
  user: string;
  host: string;
  port: number;
}

export interface SessionOptions {
  target: Endpoint;
  /** Private keys to try in order (PEM or OpenSSH format). */
  keys: string[];
  /** Tried after the keys (SSHPASS). */
  password?: string;
  jump?: Endpoint;
  connectTimeoutMs: number;
  /** OpenSSH's StrictHostKeyChecking. */
  strict: 'yes' | 'no' | 'accept-new';
  knownHosts: { read: () => Promise<string>; append: (line: string) => Promise<void> };
  warn: (message: string) => void;
  debug?: (message: string) => void;
}

export class SshError extends Error {}

/**
 * What the sandbox negotiates. Hermes has no WebAssembly for ssh2's
 * chacha20-poly1305, and compression would need zlib streams: AES-GCM/CTR and
 * no compression work with every current OpenSSH server.
 */
const ALGORITHMS: ConnectConfig['algorithms'] = {
  cipher: ['aes128-gcm@openssh.com', 'aes256-gcm@openssh.com', 'aes128-ctr', 'aes192-ctr', 'aes256-ctr'],
  compress: ['none'],
};

function verifier(options: SessionOptions, endpoint: Endpoint) {
  return (blob: Buffer, verify: (valid: boolean) => void) => {
    const { type, base64 } = describeHostKey(blob);
    options.knownHosts
      .read()
      .then(async (text) => {
        const state = checkHost(text, endpoint.host, endpoint.port, base64, type);
        if (state === 'known') return verify(true);
        if (state === 'changed' && options.strict !== 'no') {
          options.warn(
            `@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key for ${endpoint.host} (${type}) differs from ~/.ssh/known_hosts.\nRemove the old line if the host was rebuilt, then connect again.`,
          );
          return verify(false);
        }
        if (state === 'unknown' && options.strict === 'yes') {
          options.warn(`No ${type} host key is known for ${endpoint.host} and StrictHostKeyChecking is yes.`);
          return verify(false);
        }
        await options.knownHosts.append(hostLine(endpoint.host, endpoint.port, type, base64));
        options.warn(`Warning: Permanently added '${endpoint.host}' (${type}) to the list of known hosts.`);
        verify(true);
      })
      .catch(() => verify(false));
  };
}

function connect(options: SessionOptions, endpoint: Endpoint, sock: Duplex | NodeJS.ReadableStream): Promise<Client> {
  return new Promise((resolve, reject) => {
    const client = new SshClient();
    const methods: (PublicKeyAuthMethod | PasswordAuthMethod)[] = [
      ...options.keys.map((key) => ({ type: 'publickey' as const, username: endpoint.user, key })),
      ...(options.password ? [{ type: 'password' as const, username: endpoint.user, password: options.password }] : []),
    ];
    let settled = false;
    client
      .once('ready', () => {
        settled = true;
        resolve(client);
      })
      // Only the first error decides the connection. Later ones (a dropped link
      // mid-command, "Connection lost before handshake" after a timeout) end
      // the channel, which the command sees as a close; they must not surface
      // as unhandled events.
      .on('error', (error: Error & { level?: string }) => {
        if (settled) return options.debug?.(`connection error: ${error.message}`);
        settled = true;
        reject(
          new SshError(
            error.level === 'client-authentication'
              ? `${endpoint.user}@${endpoint.host}: Permission denied (publickey${options.password ? ',password' : ''}).`
              : `${endpoint.host}: ${error.message}`,
          ),
        );
      });
    client.connect({
      sock: sock as never,
      host: endpoint.host,
      port: endpoint.port,
      username: endpoint.user,
      readyTimeout: options.connectTimeoutMs,
      keepaliveInterval: 15_000,
      hostVerifier: verifier(options, endpoint) as never,
      authHandler: methods.length ? methods : (['none'] as never),
      algorithms: ALGORITHMS,
      debug: options.debug,
    });
  });
}

/** A ready session to the target, through the jump host when there is one. */
export async function openSession(options: SessionOptions): Promise<{ client: Client; close: () => void }> {
  if (!options.jump) {
    const sock = await openSocket(options.target.host, options.target.port, options.connectTimeoutMs);
    const client = await connect(options, options.target, sock);
    return { client, close: () => client.end() };
  }
  const jumpSock = await openSocket(options.jump.host, options.jump.port, options.connectTimeoutMs);
  const jump = await connect(options, options.jump, jumpSock);
  try {
    const tunnel = await new Promise<ClientChannel>((resolve, reject) =>
      jump.forwardOut('127.0.0.1', 0, options.target.host, options.target.port, (error, stream) =>
        error
          ? reject(new SshError(`jump host could not reach ${options.target.host}: ${error.message}`))
          : resolve(stream),
      ),
    );
    const client = await connect(options, options.target, tunnel);
    return {
      client,
      close: () => {
        client.end();
        jump.end();
      },
    };
  } catch (error) {
    jump.end();
    throw error;
  }
}

export interface CommandResult {
  exitCode: number;
  signal?: string;
  stdout: Uint8Array;
  stderr: Uint8Array;
}

/** Run one command; stdin (if any) is sent and closed, like `ssh host cmd < file`. */
export function runCommand(
  client: Client,
  command: string,
  options: { stdin?: Uint8Array; pty?: boolean; maxOutputBytes: number; signal?: AbortSignal },
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    client.exec(
      command,
      { pty: options.pty ? { term: 'xterm-256color', cols: 200, rows: 50 } : undefined },
      (error, stream) => {
        if (error) return reject(new SshError(error.message));
        const out: Uint8Array[] = [];
        const err: Uint8Array[] = [];
        let size = 0;
        let exitCode = -1;
        let signal: string | undefined;
        const take = (chunks: Uint8Array[]) => (chunk: Uint8Array) => {
          size += chunk.length;
          if (size > options.maxOutputBytes) {
            stream.close();
            return;
          }
          chunks.push(chunk);
        };
        stream.on('data', take(out));
        stream.stderr.on('data', take(err));
        stream.on('exit', (code: number | null, name?: string) => {
          if (typeof code === 'number') exitCode = code;
          if (name) signal = name;
        });
        stream.on('close', () => {
          const join = (chunks: Uint8Array[]) => Buffer.concat(chunks.map((chunk) => Buffer.from(chunk)));
          resolve({ exitCode, signal, stdout: join(out), stderr: join(err) });
        });
        options.signal?.addEventListener('abort', () => stream.close(), { once: true });
        if (options.stdin?.length) stream.end(Buffer.from(options.stdin));
        else stream.end();
      },
    );
  });
}
