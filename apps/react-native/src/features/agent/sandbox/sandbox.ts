import './polyfills';
import { Directory, File, Paths } from 'expo-file-system';
import { AppState } from 'react-native';
import { Bash, InMemoryFs, getCommandNames, type CommandName, type InitialFiles } from 'just-bash/browser';
import { curl } from './commands/curl';
import { portal } from './commands/portal';
import { ssh, sshCopyId, sshKeygen } from './ssh/commands';
import { knownSecrets } from '@/services/secrets/known-secrets';
import { createSandboxFetch } from './secure-fetch';
import { seal, sealBytes, secretEnv } from './secrets';

/**
 * The agent's shell: just-bash (a TypeScript bash with ~70 Unix commands over
 * an in-memory filesystem) with curl on the real network.
 *
 * Each conversation is one long terminal session over the shared filesystem:
 * its working directory and exported variables carry over between its
 * commands, while conversations running at once never move each other's
 * `cd`. The filesystem is saved to the app's documents shortly after the
 * commands stop (and when the app leaves the foreground), so files survive
 * an app restart without a full snapshot after every command.
 *
 * The cloud keys from Settings are in the environment by name (VAST_API_KEY,
 * RUNPOD_API_KEY, CIVITAI_API_KEY, HF_TOKEN), each
 * holding a placeholder rather than the key: curl's requests to that service's
 * own hosts carry the real value, and no other request does (secrets.ts).
 * Every command's output, and every saved file, has any key value replaced by
 * its placeholder, so the model and the conversation never hold one.
 */
export interface ShellResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  cwd: string;
}

const HOME = '/home/user';
const UNAVAILABLE = new Set(['html-to-markdown']);
/** Recreated by just-bash on every start; never saved. */
const GENERATED = ['/bin', '/usr/bin', '/proc', '/dev'];
/** A snapshot this large stops being saved rather than slowing every command. */
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
/** Saving serialises the whole filesystem, so a burst of commands is saved once, this long after the last. */
const SAVE_DELAY_MS = 2_000;
/** Where a conversation's terminal starts, and commands that name none. */
export const DEFAULT_SESSION = 'main';

type SessionState = { cwd: string; env: Record<string, string> };

interface Snapshot {
  version: 1;
  /** The default session's, as before conversations had their own. */
  cwd: string;
  env: Record<string, string>;
  /** Each conversation's directory and variables. */
  sessions?: Record<string, SessionState>;
  files: Record<string, { text?: string; base64?: string; mode?: number; dir?: true; link?: string }>;
}

/** Exported variables that look like credentials (SSHPASS, a pasted token) stay in memory and out of the saved file. */
const SECRET_NAME = /KEY|TOKEN|PASS|SECRET/i;
/** Files larger than this are saved as they are: model files and archives, not text holding a key. */
const SEAL_LIMIT = 8 * 1024 * 1024;

const decoder = new TextDecoder('utf-8', { fatal: true });

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Open shells by id, so a reopen first writes out what is waiting to be saved. */
const live = new Map<string, AgentShell>();

AppState.addEventListener('change', (state) => {
  if (state !== 'active') live.forEach((shell) => void shell.flush());
});

export class AgentShell {
  private saveTimer?: ReturnType<typeof setTimeout>;
  private saving?: Promise<void>;

  private constructor(
    private readonly bash: Bash,
    private readonly fs: InMemoryFs,
    private readonly file: File,
    private sessions: Record<string, SessionState>,
  ) {}

  /** One shell per id; reopening restores its files, and each session's directory and variables. */
  static async open(id = 'main'): Promise<AgentShell> {
    await live.get(id)?.flush();
    const directory = new Directory(Paths.document, 'agent-sandbox');
    if (!directory.exists) directory.create({ intermediates: true });
    const file = new File(directory, `${id}.json`);
    let snapshot: Snapshot | undefined;
    if (file.exists) {
      try {
        snapshot = JSON.parse(await file.text()) as Snapshot;
      } catch {
        snapshot = undefined; // An unreadable snapshot starts a fresh shell rather than no shell.
      }
    }
    const initial: InitialFiles = {};
    const dirs: string[] = [];
    const links: [string, string][] = [];
    for (const [path, entry] of Object.entries(snapshot?.files ?? {})) {
      if (entry.dir) dirs.push(path);
      else if (entry.link !== undefined) links.push([entry.link, path]);
      else
        initial[path] = {
          content: entry.base64 !== undefined ? base64ToBytes(entry.base64) : (entry.text ?? ''),
          mode: entry.mode,
        };
    }
    const fs = new InMemoryFs(initial);
    for (const path of dirs) fs.mkdirSync(path, { recursive: true });
    for (const [target, path] of links) await fs.symlink(target, path).catch(() => {});
    const bash = new Bash({
      fs,
      cwd: HOME,
      env: { HOME, USER: 'user', TERM: 'dumb' },
      fetch: createSandboxFetch(),
      // Our curl replaces just-bash's simplified one (custom commands win); portal is the app.
      customCommands: [curl, portal, ssh, sshKeygen, sshCopyId],
      // html-to-markdown needs a DOM parser, which React Native doesn't have.
      commands: getCommandNames().filter((name) => !UNAVAILABLE.has(name)) as CommandName[],
      // Its global lockdown patches setTimeout, Function and friends while a
      // command runs; here that realm is the whole app, so it stays off.
      defenseInDepth: false,
      // The app needs no Python, QuickJS or sqlite, and they need WebAssembly.
      python: false,
      javascript: false,
    });
    const shell = new AgentShell(bash, fs, file, {
      ...snapshot?.sessions,
      [DEFAULT_SESSION]: { cwd: snapshot?.cwd ?? HOME, env: snapshot?.env ?? {} },
    });
    live.set(id, shell);
    return shell;
  }

  /** Run a command in a session (a conversation), from its directory with its variables. */
  async exec(command: string, signal?: AbortSignal, session = DEFAULT_SESSION): Promise<ShellResult> {
    const state = this.sessions[session] ?? { cwd: HOME, env: {} };
    const secrets = knownSecrets();
    const keys = secretEnv(secrets);
    const result = await this.bash.exec(command, {
      cwd: state.cwd,
      env: { ...state.env, ...keys },
      signal,
    });
    const cwd = result.env.PWD || state.cwd;
    // Carry exported state forward, but not the keys' placeholders: they come fresh from Settings.
    const env = Object.fromEntries(Object.entries(result.env).filter(([key]) => !(key in keys)));
    this.sessions = { ...this.sessions, [session]: { cwd, env } };
    this.scheduleSave();
    return {
      stdout: seal(result.stdout, secrets),
      stderr: seal(result.stderr, secrets),
      exitCode: result.exitCode,
      cwd,
    };
  }

  /** Write out a save that is waiting, now. */
  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
      this.saving = (this.saving ?? Promise.resolve()).then(() => this.save());
    }
    await this.saving;
  }

  private scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.flush(), SAVE_DELAY_MS);
  }

  /**
   * Save files the user attached in ~/uploads, each under a free name (a
   * second `photo.jpg` becomes `photo-2.jpg`), and return the names used.
   */
  async upload(files: { name: string; bytes: Uint8Array }[]): Promise<string[]> {
    const dir = `${HOME}/uploads`;
    await this.fs.mkdir(dir, { recursive: true });
    const names: string[] = [];
    for (const { name, bytes } of files) {
      // Shell-friendly: no separators or spaces to quote.
      const clean = name.replace(/[\s/\\:*?"<>|]+/g, '-') || 'file';
      const dot = clean.lastIndexOf('.');
      const [stem, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
      let candidate = clean;
      for (let n = 2; names.includes(candidate) || (await this.fs.exists(`${dir}/${candidate}`)); n++)
        candidate = `${stem}-${n}${ext}`;
      await this.fs.writeFile(`${dir}/${candidate}`, bytes);
      names.push(candidate);
    }
    this.scheduleSave();
    return names;
  }

  /** Forget a shell's files, directory and variables; open it again to start fresh. */
  static reset(id = 'main'): void {
    const shell = live.get(id);
    if (shell?.saveTimer) clearTimeout(shell.saveTimer);
    live.delete(id);
    const file = new File(Paths.document, 'agent-sandbox', `${id}.json`);
    if (file.exists) file.delete();
  }

  private async save(): Promise<void> {
    const secrets = knownSecrets();
    const files: Snapshot['files'] = {};
    let total = 0;
    for (const path of this.fs.getAllPaths()) {
      if (path === '/' || GENERATED.some((root) => path === root || path.startsWith(`${root}/`))) continue;
      const stat = await this.fs.lstat(path);
      if (stat.isSymbolicLink) files[path] = { link: await this.fs.readlink(path) };
      else if (stat.isDirectory) files[path] = { dir: true };
      else {
        const raw = await this.fs.readFileBuffer(path);
        const bytes = raw.length <= SEAL_LIMIT ? sealBytes(raw, secrets) : raw;
        total += bytes.length;
        if (total > MAX_SNAPSHOT_BYTES) return;
        try {
          files[path] = { text: decoder.decode(bytes), mode: stat.mode };
        } catch {
          files[path] = { base64: bytesToBase64(bytes), mode: stat.mode };
        }
      }
    }
    const stored = (env: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(env)
          .filter(([name]) => !SECRET_NAME.test(name))
          .map(([name, value]) => [name, seal(value, secrets)]),
      );
    const { [DEFAULT_SESSION]: main, ...others } = this.sessions;
    const sessions = Object.fromEntries(
      Object.entries(others).map(([id, state]) => [id, { cwd: state.cwd, env: stored(state.env) }]),
    );
    const snapshot: Snapshot = {
      version: 1,
      cwd: main?.cwd ?? HOME,
      env: stored(main?.env ?? {}),
      sessions,
      files,
    };
    this.file.write(JSON.stringify(snapshot), { encoding: 'utf8' });
  }
}
