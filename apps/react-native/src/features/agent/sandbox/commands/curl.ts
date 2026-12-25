import { defineCommand, type BashOptions } from 'just-bash/browser';
import { knownSecrets, unsetServiceKeyFor } from '@/services/secrets/known-secrets';
import { keyNeededLine } from '@/features/keys/utils/key-needed';
import { unsealRequest, withheldNote } from '../secrets';

/**
 * curl for the agent's shell.
 *
 * just-bash ships a simplified curl (it follows redirects by default, has no
 * --json, --retry, -k or -r, and a short -w vocabulary). Agents write real
 * curl from memory, so this replaces it with the options they reach for,
 * parsed the way curl parses them: combined short flags (`-sSfL`), attached
 * values (`-XPOST`, `-o-`), `--opt=value`, repeated `-d` joined with `&`,
 * several URLs per call, and curl's exit codes (6/7 network, 22 -f, 28
 * timeout, 47 redirects).
 *
 * Requests go through the shell's network (expo/fetch). Options that need a
 * raw socket (a proxy, client certificates, a custom resolver) are refused
 * with a clear message rather than silently ignored. A key's placeholder sent
 * to a host that isn't the key's own gets a note on stderr, even with -s, so
 * a 401 there isn't mistaken for a bad key.
 */

type SecureFetch = NonNullable<BashOptions['fetch']>;
type FetchResult = Awaited<ReturnType<SecureFetch>>;
type Context = Parameters<Parameters<typeof defineCommand>[1]>[1];

const VERSION = 'curl/8.10.1';
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

class CurlError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

interface Options {
  urls: string[];
  method?: string;
  headers: [string, string][];
  data: { kind: 'data' | 'ascii' | 'raw' | 'binary' | 'urlencode' | 'json'; value: string }[];
  form: { name: string; value: string; literal: boolean }[];
  get: boolean;
  head: boolean;
  include: boolean;
  silent: boolean;
  showError: boolean;
  fail: boolean;
  failWithBody: boolean;
  location: boolean;
  maxRedirs?: number;
  maxTime?: number;
  connectTimeout?: number;
  outputs: string[];
  remoteName: number;
  remoteHeaderName: boolean;
  outputDir?: string;
  createDirs: boolean;
  dumpHeader?: string;
  writeOut?: string;
  verbose: boolean;
  user?: string;
  bearer?: string;
  userAgent?: string;
  referer?: string;
  cookies: string[];
  cookieJar?: string;
  uploadFile?: string;
  range?: string;
  retry: number;
  retryDelay?: number;
  retryAllErrors: boolean;
}

/** name → [option key, takes a value]. */
const LONG: Record<string, [string, boolean]> = {
  request: ['request', true],
  header: ['header', true],
  data: ['data', true],
  'data-ascii': ['data-ascii', true],
  'data-raw': ['data-raw', true],
  'data-binary': ['data-binary', true],
  'data-urlencode': ['data-urlencode', true],
  json: ['json', true],
  form: ['form', true],
  'form-string': ['form-string', true],
  get: ['get', false],
  head: ['head', false],
  include: ['include', false],
  silent: ['silent', false],
  'show-error': ['show-error', false],
  fail: ['fail', false],
  'fail-with-body': ['fail-with-body', false],
  location: ['location', false],
  'max-redirs': ['max-redirs', true],
  'max-time': ['max-time', true],
  'connect-timeout': ['connect-timeout', true],
  output: ['output', true],
  'remote-name': ['remote-name', false],
  'remote-name-all': ['remote-name-all', false],
  'remote-header-name': ['remote-header-name', false],
  'output-dir': ['output-dir', true],
  'create-dirs': ['create-dirs', false],
  'dump-header': ['dump-header', true],
  'write-out': ['write-out', true],
  verbose: ['verbose', false],
  user: ['user', true],
  'oauth2-bearer': ['oauth2-bearer', true],
  'user-agent': ['user-agent', true],
  referer: ['referer', true],
  cookie: ['cookie', true],
  'cookie-jar': ['cookie-jar', true],
  'upload-file': ['upload-file', true],
  range: ['range', true],
  url: ['url', true],
  retry: ['retry', true],
  'retry-delay': ['retry-delay', true],
  'retry-max-time': ['ignore-value', true],
  'retry-all-errors': ['retry-all-errors', false],
  'retry-connrefused': ['ignore', false],
  // Transport details the native stack decides for itself.
  insecure: ['ignore', false],
  compressed: ['ignore', false],
  'progress-bar': ['ignore', false],
  'no-progress-meter': ['silent', false],
  'no-buffer': ['ignore', false],
  globoff: ['ignore', false],
  http1: ['ignore', false],
  'http1.0': ['ignore', false],
  'http1.1': ['ignore', false],
  http2: ['ignore', false],
  'http2-prior-knowledge': ['ignore', false],
  tlsv1: ['ignore', false],
  'tlsv1.2': ['ignore', false],
  'tlsv1.3': ['ignore', false],
  ipv4: ['ignore', false],
  ipv6: ['ignore', false],
  'keepalive-time': ['ignore-value', true],
  'limit-rate': ['ignore-value', true],
  'max-filesize': ['ignore-value', true],
  'speed-time': ['ignore-value', true],
  'speed-limit': ['ignore-value', true],
  help: ['help', false],
  version: ['version', false],
  // Need a raw socket or local credentials the app can't hand over.
  proxy: ['unsupported', true],
  socks5: ['unsupported', true],
  'socks5-hostname': ['unsupported', true],
  cert: ['unsupported', true],
  key: ['unsupported', true],
  cacert: ['unsupported', true],
  resolve: ['unsupported', true],
  'connect-to': ['unsupported', true],
  interface: ['unsupported', true],
  'unix-socket': ['unsupported', true],
  config: ['unsupported', true],
  netrc: ['unsupported', false],
  'continue-at': ['unsupported', true],
  parallel: ['unsupported', false],
};

const SHORT: Record<string, string> = {
  X: 'request',
  H: 'header',
  d: 'data',
  F: 'form',
  G: 'get',
  I: 'head',
  i: 'include',
  s: 'silent',
  S: 'show-error',
  f: 'fail',
  L: 'location',
  m: 'max-time',
  o: 'output',
  O: 'remote-name',
  J: 'remote-header-name',
  D: 'dump-header',
  w: 'write-out',
  v: 'verbose',
  u: 'user',
  A: 'user-agent',
  e: 'referer',
  b: 'cookie',
  c: 'cookie-jar',
  T: 'upload-file',
  r: 'range',
  k: 'insecure',
  '#': 'progress-bar',
  N: 'no-buffer',
  g: 'globoff',
  '0': 'http1.0',
  '1': 'tlsv1',
  '4': 'ipv4',
  '6': 'ipv6',
  x: 'proxy',
  E: 'cert',
  K: 'config',
  n: 'netrc',
  C: 'continue-at',
  Z: 'parallel',
  h: 'help',
  V: 'version',
};

function parse(args: string[]): Options | { help: true } | { version: true } {
  const options: Options = {
    urls: [],
    headers: [],
    data: [],
    form: [],
    get: false,
    head: false,
    include: false,
    silent: false,
    showError: false,
    fail: false,
    failWithBody: false,
    location: false,
    outputs: [],
    remoteName: 0,
    remoteHeaderName: false,
    createDirs: false,
    verbose: false,
    cookies: [],
    retry: 0,
    retryAllErrors: false,
  };
  let help = false;
  let version = false;
  const number = (flag: string, value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed) || parsed < 0)
      throw new CurlError(2, `option --${flag}: expected a proper numerical parameter`);
    return parsed;
  };
  const apply = (key: string, flag: string, value: string | undefined) => {
    switch (key) {
      case 'request':
        options.method = value!;
        break;
      case 'header':
        for (const line of value!.split(/\r?\n/).filter(Boolean)) {
          const colon = line.indexOf(':');
          const semi = line.indexOf(';');
          if (colon > 0) options.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
          else if (semi > 0 && semi === line.length - 1) options.headers.push([line.slice(0, semi).trim(), '']);
        }
        break;
      case 'data':
      case 'data-ascii':
        options.data.push({ kind: 'data', value: value! });
        break;
      case 'data-raw':
        options.data.push({ kind: 'raw', value: value! });
        break;
      case 'data-binary':
        options.data.push({ kind: 'binary', value: value! });
        break;
      case 'data-urlencode':
        options.data.push({ kind: 'urlencode', value: value! });
        break;
      case 'json':
        options.data.push({ kind: 'json', value: value! });
        break;
      case 'form':
      case 'form-string': {
        const equals = value!.indexOf('=');
        if (equals <= 0) throw new CurlError(26, `option --${flag}: is badly used here`);
        options.form.push({
          name: value!.slice(0, equals),
          value: value!.slice(equals + 1),
          literal: key === 'form-string',
        });
        break;
      }
      case 'get':
        options.get = true;
        break;
      case 'head':
        options.head = true;
        break;
      case 'include':
        options.include = true;
        break;
      case 'silent':
        options.silent = true;
        break;
      case 'show-error':
        options.showError = true;
        break;
      case 'fail':
        options.fail = true;
        break;
      case 'fail-with-body':
        options.failWithBody = true;
        break;
      case 'location':
        options.location = true;
        break;
      case 'max-redirs':
        options.maxRedirs = number(flag, value!);
        break;
      case 'max-time':
        options.maxTime = number(flag, value!);
        break;
      case 'connect-timeout':
        options.connectTimeout = number(flag, value!);
        break;
      case 'output':
        options.outputs.push(value!);
        break;
      case 'remote-name':
        options.remoteName += 1;
        break;
      case 'remote-name-all':
        options.remoteName = Number.POSITIVE_INFINITY;
        break;
      case 'remote-header-name':
        options.remoteHeaderName = true;
        break;
      case 'output-dir':
        options.outputDir = value!;
        break;
      case 'create-dirs':
        options.createDirs = true;
        break;
      case 'dump-header':
        options.dumpHeader = value!;
        break;
      case 'write-out':
        options.writeOut = value!;
        break;
      case 'verbose':
        options.verbose = true;
        break;
      case 'user':
        options.user = value!;
        break;
      case 'oauth2-bearer':
        options.bearer = value!;
        break;
      case 'user-agent':
        options.userAgent = value!;
        break;
      case 'referer':
        options.referer = value!;
        break;
      case 'cookie':
        options.cookies.push(value!);
        break;
      case 'cookie-jar':
        options.cookieJar = value!;
        break;
      case 'upload-file':
        options.uploadFile = value!;
        break;
      case 'range':
        options.range = value!;
        break;
      case 'url':
        options.urls.push(value!);
        break;
      case 'retry':
        options.retry = number(flag, value!);
        break;
      case 'retry-delay':
        options.retryDelay = number(flag, value!);
        break;
      case 'retry-all-errors':
        options.retryAllErrors = true;
        break;
      case 'help':
        help = true;
        break;
      case 'version':
        version = true;
        break;
      case 'unsupported':
        throw new CurlError(
          2,
          `option --${flag}: is not supported in this sandbox (no raw sockets or local certificates)`,
        );
      default:
        break; // 'ignore' and 'ignore-value'
    }
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      options.urls.push(...args.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const [flag, attached] = arg.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
      const entry =
        LONG[flag] ??
        (flag.startsWith('no-') && LONG[flag.slice(3)] ? (['ignore', false] as [string, boolean]) : undefined);
      if (!entry) throw new CurlError(2, `option --${flag}: is unknown`);
      const [key, takesValue] = entry;
      let value: string | undefined;
      if (takesValue) {
        value = attached ?? args[++i];
        if (value === undefined) throw new CurlError(2, `option --${flag}: requires parameter`);
      }
      apply(key, flag, value);
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      for (let j = 1; j < arg.length; j++) {
        const key = SHORT[arg[j]];
        if (!key) throw new CurlError(2, `option -${arg[j]}: is unknown`);
        const takesValue = LONG[key]?.[1] ?? false;
        if (!takesValue) {
          apply(LONG[key]?.[0] ?? key, key, undefined);
          continue;
        }
        const value = j + 1 < arg.length ? arg.slice(j + 1) : args[++i];
        if (value === undefined) throw new CurlError(2, `option -${arg[j]}: requires parameter`);
        apply(LONG[key][0], key, value);
        break;
      }
      continue;
    }
    options.urls.push(arg);
  }
  if (help) return { help: true };
  if (version) return { version: true };
  return options;
}

// ── helpers ──────────────────────────────────────────────────────────────

const encoder = new TextEncoder();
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
const utf8 = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

function base64(text: string): string {
  return btoa(latin1(encoder.encode(text)));
}

async function readInput(ctx: Context, path: string): Promise<Uint8Array> {
  if (path === '-') return fromLatin1(String(ctx.stdin ?? ''));
  try {
    return await ctx.fs.readFileBuffer(ctx.fs.resolvePath(ctx.cwd, path));
  } catch {
    throw new CurlError(26, `Failed to open/read local data from file/application: ${path}`);
  }
}

async function writeOutput(ctx: Context, path: string, bytes: Uint8Array, createDirs: boolean) {
  const target = ctx.fs.resolvePath(ctx.cwd, path);
  try {
    if (createDirs) {
      const dir = target.slice(0, target.lastIndexOf('/')) || '/';
      await ctx.fs.mkdir(dir, { recursive: true });
    }
    await ctx.fs.writeFile(target, bytes);
  } catch {
    throw new CurlError(23, `Failure writing output to destination: ${path}`);
  }
}

/** curl's request body from -d / --data-* / --json, in order. */
async function buildData(ctx: Context, options: Options): Promise<Uint8Array | undefined> {
  if (!options.data.length) return undefined;
  const pieces: Uint8Array[] = [];
  const json = options.data.every((item) => item.kind === 'json');
  for (const item of options.data) {
    let piece: Uint8Array;
    const { kind, value } = item;
    if (kind === 'raw') piece = encoder.encode(value);
    else if (kind === 'urlencode') {
      const at = value.indexOf('@');
      const equals = value.indexOf('=');
      if (at >= 0 && (equals < 0 || at < equals)) {
        const name = value.slice(0, at);
        const content = utf8(await readInput(ctx, value.slice(at + 1)));
        piece = encoder.encode(`${name ? `${name}=` : ''}${encodeURIComponent(content)}`);
      } else if (equals >= 0) {
        const name = value.slice(0, equals);
        piece = encoder.encode(`${name ? `${name}=` : ''}${encodeURIComponent(value.slice(equals + 1))}`);
      } else piece = encoder.encode(encodeURIComponent(value));
    } else if (value.startsWith('@')) {
      piece = await readInput(ctx, value.slice(1));
      // -d @file drops carriage returns and newlines; --data-binary and --json keep the bytes.
      if (kind === 'data') piece = piece.filter((byte) => byte !== 0x0a && byte !== 0x0d);
    } else piece = encoder.encode(value);
    pieces.push(piece);
  }
  // Separate -d pieces with &, but concatenate --json ones, as curl does.
  const joined: Uint8Array[] = [];
  pieces.forEach((piece, index) => {
    if (index > 0 && !json) joined.push(encoder.encode('&'));
    joined.push(piece);
  });
  return concat(joined);
}

async function buildForm(ctx: Context, options: Options): Promise<{ body: Uint8Array; type: string }> {
  const boundary = `------------------------${Math.random().toString(16).slice(2).padEnd(16, '0')}`;
  const parts: Uint8Array[] = [];
  for (const field of options.form) {
    let { value } = field;
    let filename: string | undefined;
    let type: string | undefined;
    let content: Uint8Array;
    if (!field.literal) {
      const segments = value.split(';');
      value = segments[0];
      for (const segment of segments.slice(1)) {
        const [key, ...rest] = segment.split('=');
        if (key.trim() === 'type') type = rest.join('=');
        if (key.trim() === 'filename') filename = rest.join('=').replace(/^"|"$/g, '');
      }
    }
    if (!field.literal && value.startsWith('@')) {
      const path = value.slice(1);
      content = await readInput(ctx, path);
      filename ??= path === '-' ? '' : path.split('/').pop();
      type ??= 'application/octet-stream';
    } else if (!field.literal && value.startsWith('<')) {
      content = await readInput(ctx, value.slice(1));
    } else content = encoder.encode(value);
    let head = `--${boundary}\r\nContent-Disposition: form-data; name="${field.name}"`;
    if (filename !== undefined) head += `; filename="${filename}"`;
    head += '\r\n';
    if (type) head += `Content-Type: ${type}\r\n`;
    parts.push(encoder.encode(`${head}\r\n`), content, encoder.encode('\r\n'));
  }
  parts.push(encoder.encode(`--${boundary}--\r\n`));
  return { body: concat(parts), type: `multipart/form-data; boundary=${boundary}` };
}

function statusLine(status: number, statusText: string) {
  return `HTTP/1.1 ${status}${statusText ? ` ${statusText}` : ''}`;
}

function headerBlock(block: { status: number; statusText: string; headers: Record<string, string> }) {
  const lines = [statusLine(block.status, block.statusText)];
  for (const [name, value] of Object.entries(block.headers)) lines.push(`${name}: ${value}`);
  return `${lines.join('\r\n')}\r\n\r\n`;
}

function remoteName(url: string, result?: FetchResult, fromHeader = false): string {
  if (fromHeader && result) {
    const disposition = result.headers['content-disposition'] ?? '';
    const match = /filename\*=(?:UTF-8'')?([^;]+)|filename="?([^";]+)"?/i.exec(disposition);
    const name = match ? decodeURIComponent((match[1] ?? match[2]).trim()) : '';
    if (name) return name.split('/').pop()!;
  }
  const path = new URL(url).pathname;
  const name = decodeURIComponent(path.split('/').pop() ?? '');
  if (!name) throw new CurlError(23, 'Remote file name has no length');
  return name;
}

function writeOut(format: string, info: Record<string, string>, headers: Record<string, string>) {
  let stdout = '';
  let stderr = '';
  let toStderr = false;
  const out = (text: string) => {
    if (toStderr) stderr += text;
    else stdout += text;
  };
  const text = format.replace(/\\([ntr\\])/g, (_, c: string) => ({ n: '\n', t: '\t', r: '\r', '\\': '\\' })[c]!);
  const pattern = /%%|%\{([a-z_]+)\}|%header\{([^}]+)\}/gi;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    out(text.slice(last, match.index));
    last = match.index! + match[0].length;
    if (match[0] === '%%') out('%');
    else if (match[2]) out(headers[match[2].toLowerCase()] ?? '');
    else if (match[1] === 'stderr') toStderr = true;
    else if (match[1] === 'stdout') toStderr = false;
    else if (match[1] === 'json') out(JSON.stringify(info));
    else if (match[1] === 'header_json')
      out(JSON.stringify(Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, [v]]))));
    else out(info[match[1]] ?? '');
  }
  out(text.slice(last));
  return { stdout, stderr };
}

function curlErrorFor(error: unknown): CurlError {
  if (error instanceof CurlError) return error;
  const message = error instanceof Error ? error.message : String(error);
  if (/timed out/i.test(message)) return new CurlError(28, message);
  if (/redirects followed/i.test(message)) return new CurlError(47, message);
  if (/larger than/i.test(message)) return new CurlError(63, message);
  if (/abort/i.test(message)) return new CurlError(42, 'Operation was aborted');
  return new CurlError(7, `Failed to connect: ${message}`);
}

const HELP = `Usage: curl [options...] <url>...
 -X, --request <method>       HTTP method
 -H, --header <header>        Extra header ("Name: value", "Name;" for empty)
 -d, --data <data>            POST data (@file, @- for stdin); repeats join with &
     --data-raw / --data-binary / --data-urlencode <data>
     --json <data>            JSON body; sets Content-Type and Accept
 -F, --form <name=content>    Multipart field (name=@file;type=..., name=<file)
 -G, --get                    Put -d data in the query string
 -u, --user <user:pass>       Basic auth      --oauth2-bearer <token>
 -A, --user-agent <name>      -e, --referer <url>
 -b, --cookie <data|file>     -c, --cookie-jar <file>
 -T, --upload-file <file>     PUT a file (- for stdin)
 -r, --range <range>          Byte range
 -o, --output <file>          -O, --remote-name   -J, --remote-header-name
     --output-dir <dir>       --create-dirs
 -D, --dump-header <file>     -i, --include       -I, --head
 -L, --location               Follow redirects    --max-redirs <num>
 -m, --max-time <s>           --connect-timeout <s>
     --retry <num>            --retry-delay <s>   --retry-all-errors
 -f, --fail                   --fail-with-body
 -s, --silent                 -S, --show-error    -v, --verbose
 -w, --write-out <format>     %{http_code} %{url_effective} %{content_type}
                              %{size_download} %{time_total} %{num_redirects}
                              %{redirect_url} %{json} %{header_json} %header{name}
TLS, HTTP version and compression are handled by the system (-k, --compressed,
--http2 are accepted and have no effect). Proxies and client certificates are
not available in this sandbox.
`;

// ── the command ──────────────────────────────────────────────────────────

export const curl = defineCommand('curl', async (args, ctx) => {
  let stdout = '';
  let stderr = '';
  let exitCode = 0;
  let options: Options;
  try {
    const parsed = parse(args);
    if ('help' in parsed) return { stdout: HELP, stderr: '', exitCode: 0 };
    if ('version' in parsed) return { stdout: `${VERSION} (Comfy Portal sandbox)\n`, stderr: '', exitCode: 0 };
    options = parsed;
    if (!options.urls.length) throw new CurlError(2, 'no URL specified');
  } catch (error) {
    const failure = curlErrorFor(error);
    return {
      stdout: '',
      stderr: `curl: ${failure.message}\ncurl: try 'curl --help' for more information\n`,
      exitCode: failure.code,
    };
  }
  if (!ctx.fetch) return { stdout: '', stderr: 'curl: network access is not available\n', exitCode: 7 };

  const report = (failure: CurlError) => {
    exitCode = failure.code;
    if (!options.silent || options.showError) stderr += `curl: (${failure.code}) ${failure.message}\n`;
  };

  let outputIndex = 0;
  for (let index = 0; index < options.urls.length; index++) {
    let url = options.urls[index];
    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
    try {
      new URL(url);
    } catch {
      report(new CurlError(3, `URL rejected: Malformed input to a URL function`));
      continue;
    }
    try {
      // Request.
      let body: Uint8Array | undefined = await buildData(ctx, options);
      const headers = new Map<string, [string, string]>();
      const setHeader = (name: string, value: string, replace = true) => {
        if (replace || !headers.has(name.toLowerCase())) headers.set(name.toLowerCase(), [name, value]);
      };
      setHeader('User-Agent', options.userAgent ?? VERSION);
      setHeader('Accept', '*/*');
      if (options.referer) setHeader('Referer', options.referer);
      if (options.user)
        setHeader('Authorization', `Basic ${base64(options.user.includes(':') ? options.user : `${options.user}:`)}`);
      if (options.bearer) setHeader('Authorization', `Bearer ${options.bearer}`);
      if (options.range) setHeader('Range', `bytes=${options.range}`);
      const cookies: string[] = [];
      for (const cookie of options.cookies) {
        if (cookie.includes('=')) cookies.push(cookie);
        else {
          // A file: Netscape cookie-jar lines, or plain "name=value" lines.
          const text = utf8(await readInput(ctx, cookie).catch(() => new Uint8Array()));
          for (const line of text.split('\n')) {
            const fields = line.split('\t');
            if (fields.length >= 7 && !line.startsWith('#')) cookies.push(`${fields[5]}=${fields[6].trim()}`);
            else if (line.includes('=') && !line.startsWith('#')) cookies.push(line.trim());
          }
        }
      }
      if (cookies.length) setHeader('Cookie', cookies.join('; '));

      let method = options.method;
      if (options.form.length) {
        const form = await buildForm(ctx, options);
        body = form.body;
        setHeader('Content-Type', form.type);
        method ??= 'POST';
      } else if (options.uploadFile) {
        body = await readInput(ctx, options.uploadFile);
        method ??= 'PUT';
        if (url.endsWith('/') && options.uploadFile !== '-') url += options.uploadFile.split('/').pop();
      } else if (body !== undefined) {
        if (options.get) {
          const target = new URL(url);
          target.search = target.search ? `${target.search}&${utf8(body)}` : `?${utf8(body)}`;
          url = target.toString();
          body = undefined;
          method ??= options.head ? 'HEAD' : 'GET';
        } else {
          const json = options.data.every((item) => item.kind === 'json');
          setHeader('Content-Type', json ? 'application/json' : 'application/x-www-form-urlencoded', false);
          if (json) setHeader('Accept', 'application/json');
          method ??= 'POST';
        }
      }
      method ??= options.head ? 'HEAD' : 'GET';
      // -H wins over everything curl adds; "Name:" with no value removes it.
      for (const [name, value] of options.headers) {
        if (value === '' && !headers.has(name.toLowerCase())) setHeader(name, '');
        else if (value === '') headers.delete(name.toLowerCase());
        else setHeader(name, value);
      }

      // The network swaps placeholders itself; this only says when one stays a placeholder.
      const { withheld } = unsealRequest(
        { url, headers: new Headers(Object.fromEntries([...headers.values()])), body },
        knownSecrets(),
      );
      if (withheld.length) stderr += `curl: note: ${withheldNote(withheld).replace(/\n/g, '\ncurl: note: ')}\n`;
      // A service the user has no key for: the chat offers to add one (features/keys/utils/key-needed.ts).
      const unset = unsetServiceKeyFor(url);
      if (unset) stderr += `curl: note: ${unset.name} is not set; ${keyNeededLine([unset.id])}\n`;

      const timeoutSeconds = options.maxTime ?? options.connectTimeout;
      const started = Date.now();
      let result: FetchResult | undefined;
      let attempt = 0;
      for (;;) {
        try {
          result = await ctx.fetch(url, {
            method,
            headers: Object.fromEntries([...headers.values()]),
            body: body as never,
            followRedirects: options.location,
            maxRedirects: options.maxRedirs,
            timeoutMs: timeoutSeconds ? timeoutSeconds * 1000 : undefined,
            signal: ctx.signal,
          });
          if (
            attempt < options.retry &&
            (RETRY_STATUSES.has(result.status) || (options.retryAllErrors && result.status >= 400))
          ) {
            throw new CurlError(22, `HTTP ${result.status}`);
          }
          break;
        } catch (error) {
          if (attempt >= options.retry || ctx.signal?.aborted) {
            if (result) break; // retries exhausted on an HTTP status: keep the last answer
            throw error;
          }
          attempt += 1;
          const delay = (options.retryDelay ?? 2 ** (attempt - 1)) * 1000;
          if (!options.silent)
            stderr += `Warning: Problem (${error instanceof Error ? error.message : 'error'}). Will retry in ${delay / 1000} seconds. ${options.retry - attempt + 1} retries left.\n`;
          await (ctx.sleep ? ctx.sleep(delay) : new Promise((resolve) => setTimeout(resolve, delay)));
          result = undefined;
        }
      }
      if (!result) throw new CurlError(7, 'No response');
      const seconds = ((Date.now() - started) / 1000).toFixed(6);

      // Verbose trace on stderr.
      if (options.verbose) {
        const target = new URL(url);
        stderr += `> ${method} ${target.pathname}${target.search} HTTP/1.1\n> Host: ${target.host}\n`;
        for (const [name, value] of headers.values())
          stderr += `> ${name}: ${/^authorization$/i.test(name) ? '[redacted]' : value}\n`;
        stderr += '>\n';
        for (const hop of [...(result.redirectChain ?? []), result])
          stderr += headerBlock(hop)
            .split('\r\n')
            .filter((line, i, all) => i < all.length - 2)
            .map((line) => `< ${line}\n`)
            .join('');
        stderr += '<\n';
      }

      // Cookie jar: Netscape format, one line per Set-Cookie.
      if (options.cookieJar) {
        const host = new URL(result.url).hostname;
        const lines = ['# Netscape HTTP Cookie File'];
        for (const raw of (result.headers['set-cookie'] ?? '').split(/,(?=\s*[^;,=\s]+=)/)) {
          const [pair] = raw.split(';');
          const equals = pair.indexOf('=');
          if (equals > 0)
            lines.push(
              [host, 'FALSE', '/', 'FALSE', '0', pair.slice(0, equals).trim(), pair.slice(equals + 1).trim()].join(
                '\t',
              ),
            );
        }
        await writeOutput(ctx, options.cookieJar, encoder.encode(`${lines.join('\n')}\n`), options.createDirs);
      }

      const blocks = [...(result.redirectChain ?? []), result].map(headerBlock).join('');
      if (options.dumpHeader) {
        if (options.dumpHeader === '-') stdout += blocks;
        else await writeOutput(ctx, options.dumpHeader, encoder.encode(blocks), options.createDirs);
      }

      const failed = result.status >= 400 && (options.fail || options.failWithBody);
      let payload = options.head ? new Uint8Array() : result.body;
      if (failed && !options.failWithBody) payload = new Uint8Array();
      const shown = options.include || options.head ? concat([encoder.encode(blocks), payload]) : payload;

      // Where the body goes: -o, -O (per URL, in order), or stdout.
      let outputPath: string | undefined;
      if (outputIndex < options.outputs.length) outputPath = options.outputs[outputIndex];
      else if (outputIndex - options.outputs.length < options.remoteName)
        outputPath = remoteName(url, result, options.remoteHeaderName); // curl names it after the URL asked for, not where it redirected
      outputIndex += 1;
      if (outputPath && outputPath !== '-' && options.outputDir && !outputPath.startsWith('/'))
        outputPath = `${options.outputDir.replace(/\/+$/, '')}/${outputPath}`;
      if (outputPath && outputPath !== '-') await writeOutput(ctx, outputPath, shown, options.createDirs);
      else stdout += latin1(shown);

      if (options.writeOut) {
        const format = options.writeOut.startsWith('@')
          ? utf8(await readInput(ctx, options.writeOut.slice(1)))
          : options.writeOut;
        const info: Record<string, string> = {
          http_code: String(result.status).padStart(3, '0'),
          response_code: String(result.status),
          http_version: '1.1',
          method,
          url: options.urls[index],
          url_effective: result.url,
          content_type: result.headers['content-type'] ?? '',
          size_download: String(result.body.length),
          size_header: String(encoder.encode(blocks).length),
          size_upload: String(body?.length ?? 0),
          time_total: seconds,
          time_starttransfer: seconds,
          num_redirects: String(result.redirectChain?.length ?? 0),
          redirect_url:
            result.status >= 300 && result.status < 400
              ? result.headers.location
                ? new URL(result.headers.location, result.url).toString()
                : ''
              : '',
          filename_effective: outputPath ?? '',
          exitcode: failed ? '22' : '0',
          errormsg: failed ? `The requested URL returned error: ${result.status}` : '',
        };
        const written = writeOut(format, info, result.headers);
        stdout += written.stdout;
        stderr += written.stderr;
      }
      if (failed) report(new CurlError(22, `The requested URL returned error: ${result.status}`));
    } catch (error) {
      report(curlErrorFor(error));
    }
  }
  return { stdout, stderr, exitCode, stdoutKind: 'bytes' as const };
});
