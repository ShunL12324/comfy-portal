import { ensureSshKeyPair } from '@/services/ssh-keys';
import { defineCommand } from 'just-bash/browser';
import { openSession, runCommand, type Endpoint, type SessionOptions } from './session';

/**
 * ssh, ssh-keygen -y and ssh-copy-id for the agent's shell.
 *
 * `ssh [opts] [user@]host command…` runs one command and passes its stdout,
 * stderr and exit status through, with stdin forwarded. There is no terminal
 * in the sandbox, so a session without a command is refused rather than
 * hanging. Authentication tries -i keys, then ~/.ssh/id_ed25519 / id_ecdsa /
 * id_rsa in the sandbox, then the app's own key (the one vast and RunPod put on
 * rentals), then $SSHPASS as a password. Host keys are pinned in
 * ~/.ssh/known_hosts (accept-new by default).
 */

type Context = Parameters<Parameters<typeof defineCommand>[1]>[1];

const MAX_OUTPUT = 16 * 1024 * 1024;
const IGNORED_FLAGS = new Set(['T', 'n', '4', '6', 'x', 'a', 'C', 'q', 'k', 'K', 'A', 'X', 'Y', 'f']);
const VALUE_FLAGS = new Set(['p', 'l', 'i', 'o', 'J', 'F', 'E', 'c', 'm', 'b', 'S', 'W', 'w', 'O', 'Q', 'B', 'e']);
const UNSUPPORTED = new Set(['L', 'R', 'D', 'N', 'W', 'w', 'O', 'S', 'M']);

const latin1 = (bytes: Uint8Array) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
};
const fromLatin1 = (text: string) => {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return bytes;
};

class UsageError extends Error {}

interface Parsed {
  target?: string;
  command: string[];
  port?: number;
  user?: string;
  identities: string[];
  options: Record<string, string>;
  jump?: string;
  pty: boolean;
  verbose: boolean;
  quiet: boolean;
}

function parseArgs(args: string[]): Parsed {
  const parsed: Parsed = { command: [], identities: [], options: {}, pty: false, verbose: false, quiet: false };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (parsed.target) {
      parsed.command.push(...args.slice(i));
      break;
    }
    if (arg === '--') {
      parsed.target = args[++i];
      parsed.command.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      parsed.target = arg;
      continue;
    }
    for (let j = 1; j < arg.length; j++) {
      const flag = arg[j];
      if (UNSUPPORTED.has(flag))
        throw new UsageError(
          `-${flag} (forwarding, control sockets, background sessions) is not available in the sandbox`,
        );
      if (VALUE_FLAGS.has(flag)) {
        const value = j + 1 < arg.length ? arg.slice(j + 1) : args[++i];
        if (value === undefined) throw new UsageError(`option requires an argument -- ${flag}`);
        if (flag === 'p') parsed.port = Number(value);
        else if (flag === 'l') parsed.user = value;
        else if (flag === 'i') parsed.identities.push(value);
        else if (flag === 'J') parsed.jump = value;
        else if (flag === 'o') {
          const [key, ...rest] = value.split('=');
          parsed.options[key.trim().toLowerCase()] = rest.join('=').trim() || (rest.length ? '' : (args[++i] ?? ''));
        }
        break;
      }
      if (flag === 't') parsed.pty = true;
      else if (flag === 'v') parsed.verbose = true;
      else if (flag === 'q') parsed.quiet = true;
      else if (!IGNORED_FLAGS.has(flag)) throw new UsageError(`unknown option -- ${flag}`);
    }
  }
  return parsed;
}

/** `[user@]host[:port]` or `ssh://user@host:port`. */
function parseEndpoint(spec: string, defaults: { user: string; port: number }): Endpoint {
  let rest = spec.replace(/^ssh:\/\//, '');
  let user = defaults.user;
  let port = defaults.port;
  const at = rest.lastIndexOf('@');
  if (at >= 0) {
    user = rest.slice(0, at);
    rest = rest.slice(at + 1);
  }
  const bracket = /^\[([^\]]+)\](?::(\d+))?$/.exec(rest);
  if (bracket) return { user, host: bracket[1], port: bracket[2] ? Number(bracket[2]) : port };
  const colon = rest.split(':');
  if (colon.length === 2 && /^\d+$/.test(colon[1])) {
    rest = colon[0];
    port = Number(colon[1]);
  }
  return { user, host: rest, port };
}

function home(ctx: Context) {
  return ctx.env.get('HOME') || '/home/user';
}

async function readText(ctx: Context, path: string): Promise<string | undefined> {
  try {
    return await ctx.fs.readFile(ctx.fs.resolvePath(ctx.cwd, path.replace(/^~(?=\/|$)/, home(ctx))));
  } catch {
    return undefined;
  }
}

/** The keys to offer: -i files, then (unless IdentitiesOnly) ~/.ssh/id_* and the app key. */
async function identities(
  ctx: Context,
  parsed: Pick<Parsed, 'identities' | 'options'>,
  warnings: string[],
): Promise<string[]> {
  if (parsed.options.pubkeyauthentication?.toLowerCase() === 'no') return [];
  const keys: string[] = [];
  for (const path of parsed.identities) {
    const key = await readText(ctx, path);
    // Like OpenSSH: a missing identity file is only a warning.
    if (key) keys.push(key);
    else warnings.push(`Warning: Identity file ${path} not accessible: No such file or directory.`);
  }
  if (parsed.options.identitiesonly?.toLowerCase() === 'yes') return keys;
  for (const name of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
    const key = await readText(ctx, `~/.ssh/${name}`);
    if (key) keys.push(key);
  }
  try {
    keys.push((await ensureSshKeyPair()).privateKeyPem);
  } catch {
    // No keychain (web): sandbox keys and SSHPASS only.
  }
  return keys;
}

function knownHostsStore(ctx: Context, file: string) {
  const path = ctx.fs.resolvePath(ctx.cwd, file.replace(/^~(?=\/|$)/, home(ctx)));
  return {
    read: async () => (await readText(ctx, path)) ?? '',
    append: async (line: string) => {
      await ctx.fs.mkdir(path.slice(0, path.lastIndexOf('/')) || '/', { recursive: true });
      await ctx.fs.appendFile(path, line);
    },
  };
}

function sessionOptions(
  ctx: Context,
  parsed: Parsed,
  target: Endpoint,
  keys: string[],
  warnings: string[],
): SessionOptions {
  const strict = (parsed.options.stricthostkeychecking ?? 'accept-new').toLowerCase();
  const timeout = Number(parsed.options.connecttimeout ?? 15);
  return {
    target,
    keys,
    password:
      parsed.options.passwordauthentication?.toLowerCase() === 'no' ? undefined : ctx.env.get('SSHPASS') || undefined,
    jump: parsed.jump ? parseEndpoint(parsed.jump, { user: target.user, port: 22 }) : undefined,
    connectTimeoutMs: (Number.isFinite(timeout) && timeout > 0 ? timeout : 15) * 1000,
    strict: strict === 'yes' ? 'yes' : strict === 'no' ? 'no' : 'accept-new',
    knownHosts: knownHostsStore(ctx, parsed.options.userknownhostsfile ?? '~/.ssh/known_hosts'),
    warn: (message) => warnings.push(message),
    debug: parsed.verbose ? (message) => warnings.push(`debug1: ${message}`) : undefined,
  };
}

function targetOf(ctx: Context, parsed: Parsed): Endpoint {
  if (!parsed.target)
    throw new UsageError('usage: ssh [-p port] [-i identity] [-J jump] [-o option] [user@]host command');
  const defaults = {
    user: parsed.user ?? parsed.options.user ?? ctx.env.get('USER') ?? 'root',
    port: parsed.port ?? (parsed.options.port ? Number(parsed.options.port) : 22),
  };
  const endpoint = parseEndpoint(parsed.target, defaults);
  if (parsed.user) endpoint.user = parsed.user;
  return endpoint;
}

export const ssh = defineCommand('ssh', async (args, ctx) => {
  let parsed: Parsed;
  try {
    parsed = parseArgs(args);
  } catch (error) {
    return { stdout: '', stderr: `ssh: ${(error as Error).message}\n`, exitCode: 255 };
  }
  const warnings: string[] = [];
  const stderrOf = (extra = '') =>
    (parsed.quiet ? warnings.filter((line) => line.startsWith('@@@')) : warnings).map((line) => `${line}\n`).join('') +
    extra;
  try {
    const target = targetOf(ctx, parsed);
    if (!parsed.command.length)
      throw new UsageError(
        'no command given: the sandbox has no terminal, so run one command per ssh call (ssh host "cmd1 && cmd2")',
      );
    const session = await openSession(
      sessionOptions(ctx, parsed, target, await identities(ctx, parsed, warnings), warnings),
    );
    try {
      const stdin = ctx.stdin ? fromLatin1(String(ctx.stdin)) : undefined;
      const result = await runCommand(session.client, parsed.command.join(' '), {
        stdin,
        pty: parsed.pty,
        maxOutputBytes: MAX_OUTPUT,
        signal: ctx.signal,
      });
      return {
        stdout: latin1(result.stdout),
        stdoutKind: 'bytes' as const,
        stderr: stderrOf(new TextDecoder().decode(result.stderr)),
        // Like OpenSSH: the remote status, or 255 when there is none (killed, cut off).
        exitCode: result.exitCode >= 0 ? result.exitCode : 255,
      };
    } finally {
      session.close();
    }
  } catch (error) {
    const message = error instanceof UsageError ? `ssh: ${error.message}` : (error as Error).message;
    return { stdout: '', stderr: stderrOf(`${message}\n`), exitCode: 255 };
  }
});

/** `ssh-keygen -y [-f file]`: the public key of a sandbox key file, or of the app's own key. */
export const sshKeygen = defineCommand('ssh-keygen', async (args, ctx) => {
  if (!args.includes('-y'))
    return {
      stdout: '',
      stderr:
        'ssh-keygen: only -y [-f file] is available (print a public key); the app key is used when -f is omitted\n',
      exitCode: 1,
    };
  const file = args[args.indexOf('-f') + 1];
  if (args.includes('-f') && file) {
    const text = await readText(ctx, file);
    if (!text) return { stdout: '', stderr: `${file}: No such file or directory\n`, exitCode: 1 };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { parseKey } = require('ssh2/lib/protocol/keyParser.js') as {
      parseKey: (data: string) => { getPublicSSH: () => Buffer; type: string; comment?: string } | Error;
    };
    const key = parseKey(text);
    if (key instanceof Error) return { stdout: '', stderr: `${file}: ${key.message}\n`, exitCode: 1 };
    return {
      stdout: `${key.type} ${key.getPublicSSH().toString('base64')}${key.comment ? ` ${key.comment}` : ''}\n`,
      stderr: '',
      exitCode: 0,
    };
  }
  try {
    return { stdout: `${(await ensureSshKeyPair()).publicKeyOpenSsh}\n`, stderr: '', exitCode: 0 };
  } catch {
    return { stdout: '', stderr: 'ssh-keygen: the app key is not available here\n', exitCode: 1 };
  }
});

/** `ssh-copy-id [-p port] [user@]host`: authorise the app's key, logging in with $SSHPASS or a key that already works. */
export const sshCopyId = defineCommand('ssh-copy-id', async (args, ctx) => {
  let parsed: Parsed;
  try {
    parsed = parseArgs(args.filter((arg) => arg !== '-f'));
  } catch (error) {
    return { stdout: '', stderr: `ssh-copy-id: ${(error as Error).message}\n`, exitCode: 1 };
  }
  const warnings: string[] = [];
  try {
    const target = targetOf(ctx, parsed);
    const publicKey = (await ensureSshKeyPair()).publicKeyOpenSsh.trim();
    const quoted = `'${publicKey.replace(/'/g, `'\\''`)}'`;
    const script = `umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && (grep -qxF ${quoted} ~/.ssh/authorized_keys && echo present || (echo ${quoted} >> ~/.ssh/authorized_keys && echo added))`;
    const session = await openSession(
      sessionOptions(ctx, parsed, target, await identities(ctx, { ...parsed, identities: [] }, warnings), warnings),
    );
    try {
      const result = await runCommand(session.client, script, { maxOutputBytes: 4096, signal: ctx.signal });
      const state = new TextDecoder().decode(result.stdout).trim();
      if (result.exitCode !== 0)
        return { stdout: '', stderr: warnings.join('\n') + new TextDecoder().decode(result.stderr), exitCode: 1 };
      return {
        stdout:
          state === 'present'
            ? `The app key is already authorised on ${target.user}@${target.host}.\n`
            : `Number of key(s) added: 1\n\nNow try logging into the machine, with: "ssh ${target.user}@${target.host}"\n`,
        stderr: warnings.map((line) => `${line}\n`).join(''),
        exitCode: 0,
      };
    } finally {
      session.close();
    }
  } catch (error) {
    return {
      stdout: '',
      stderr: `${warnings.map((line) => `${line}\n`).join('')}${(error as Error).message}\n`,
      exitCode: 1,
    };
  }
});
