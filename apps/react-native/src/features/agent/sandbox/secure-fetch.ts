import { fetch as expoFetch } from 'expo/fetch';
import type { BashOptions } from 'just-bash/browser';
import { knownSecrets, type KnownSecret } from '@/services/secrets/known-secrets';
import { seal, sealBytes, unsealRequest } from './secrets';

type SecureFetch = NonNullable<BashOptions['fetch']>;

/**
 * The network under the sandbox's curl and wget.
 *
 * just-bash normally builds this from its own guarded fetch, which needs
 * Node's DNS and sockets. Here requests go through expo/fetch (native
 * URLSession / OkHttp, streaming bodies), and this adapter keeps the parts
 * curl relies on: redirects followed hop by hop with `redirect: 'manual'`
 * (so `-L`, `--max-redirs` and `-D` see every hop, the way real curl does),
 * a per-request timeout, cancellation, and a response size cap enforced while
 * the body streams in.
 *
 * It is also where keys are swapped (secrets.ts): each hop goes out with the
 * placeholders of keys allowed on its host replaced by their values, and
 * comes back, headers, redirect target and body, with any value replaced by
 * its placeholder.
 */
export interface SandboxFetchOptions {
  /** Default 30 s, as just-bash's own network layer. */
  timeoutMs?: number;
  /** Default 20, as curl. */
  maxRedirects?: number;
  /** Default 50 MB: enough for model metadata and small files, not for a checkpoint. */
  maxResponseSize?: number;
  fetchImpl?: typeof expoFetch;
  /** Default: the app's keys, read when each request starts. */
  secrets?: () => readonly KnownSecret[];
}

type Result = Awaited<ReturnType<SecureFetch>>;
type Hop = NonNullable<Result['redirectChain']>[number];

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Larger bodies are model files and archives, not text that could echo a key back. */
const SEAL_LIMIT = 8 * 1024 * 1024;

function headerRecord(headers: Headers, secrets: readonly KnownSecret[]): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((raw, key) => {
    const value = seal(raw, secrets);
    out[key.toLowerCase()] = out[key.toLowerCase()] ? `${out[key.toLowerCase()]}, ${value}` : value;
  });
  return out;
}

async function readBody(response: Response, limit: number, signal: AbortSignal): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw new Error(`Response is larger than ${limit} bytes`);
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    signal.throwIfAborted();
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error(`Response is larger than ${limit} bytes`);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

export function createSandboxFetch(options: SandboxFetchOptions = {}): SecureFetch {
  const fetchImpl = options.fetchImpl ?? expoFetch;
  const defaultTimeout = options.timeoutMs ?? 30_000;
  const redirectLimit = options.maxRedirects ?? 20;
  const sizeLimit = options.maxResponseSize ?? 50 * 1024 * 1024;
  const readSecrets = options.secrets ?? knownSecrets;

  return async (url, request = {}) => {
    const secrets = readSecrets();
    const timeout = AbortSignal.timeout(Math.min(request.timeoutMs ?? defaultTimeout, defaultTimeout));
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const maxRedirects = Math.min(request.maxRedirects ?? redirectLimit, redirectLimit);
    const chain: Hop[] = [];
    let method = (request.method ?? 'GET').toUpperCase();
    let body = request.body;
    let headers = new Headers(request.headers);
    let current = url;

    try {
      for (;;) {
        // Each hop carries values only for its own host; `headers` and `body` keep the placeholders.
        const wire = unsealRequest(
          { url: current, headers, body: method === 'GET' || method === 'HEAD' ? undefined : body },
          secrets,
        );
        const response = await fetchImpl(wire.url, {
          method,
          headers: wire.headers,
          body: wire.body,
          redirect: 'manual',
          signal,
        });
        const location = response.headers.get('location');
        if (request.followRedirects && REDIRECTS.has(response.status) && location) {
          if (chain.length >= maxRedirects) throw new Error(`Maximum (${maxRedirects}) redirects followed`);
          chain.push({
            status: response.status,
            statusText: response.statusText,
            headers: headerRecord(response.headers, secrets),
          });
          await response.body?.cancel().catch(() => {});
          const next = new URL(seal(location, secrets), current);
          // Browsers and curl -L turn a redirected POST into a GET for 301/302/303.
          if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === 'POST')) {
            method = method === 'HEAD' ? 'HEAD' : 'GET';
            body = undefined;
            headers = new Headers(headers);
            headers.delete('content-type');
            headers.delete('content-length');
          }
          // Credentials never follow a redirect to another origin.
          if (next.origin !== new URL(current).origin) {
            headers = new Headers(headers);
            headers.delete('authorization');
            headers.delete('cookie');
          }
          current = next.toString();
          continue;
        }
        const received = method === 'HEAD' ? new Uint8Array(0) : await readBody(response, sizeLimit, signal);
        return {
          status: response.status,
          statusText: response.statusText,
          headers: headerRecord(response.headers, secrets),
          body: received.length <= SEAL_LIMIT ? sealBytes(received, secrets) : received,
          url: current,
          ...(chain.length ? { redirectChain: chain } : {}),
        };
      }
    } catch (error) {
      if (timeout.aborted && !request.signal?.aborted)
        throw new Error(
          `Operation timed out after ${Math.min(request.timeoutMs ?? defaultTimeout, defaultTimeout)} ms`,
        );
      throw error;
    }
  };
}
