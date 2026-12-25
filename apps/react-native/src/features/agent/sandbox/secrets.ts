import { hostAllowed, knownSecrets, placeholder, type KnownSecret } from '@/services/secrets/known-secrets';
import { scrubSecrets } from '@/utils/secret-scrub';

/**
 * Keys in the agent's shell, by reference only.
 *
 * Each key's variable holds `placeholder(name)`, never the value, so `env`,
 * `echo` and anything the model reads show only the placeholder. The shell's
 * network (secure-fetch.ts) puts the value in place of the placeholder on a
 * request to that key's own hosts, and nowhere else. A value on its way in
 * (a response, a redirect) or out to another host turns back into the
 * placeholder, so the value itself never enters the sandbox.
 */

const encoder = new TextEncoder();

/** Bytes as one character each, so a byte body can be searched and edited as text without decoding it. */
function latin1(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return text;
}

function fromLatin1(text: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/** The variables a command runs with: each key the agent can use, as its placeholder. */
export function secretEnv(secrets: readonly KnownSecret[] = knownSecrets()): Record<string, string> {
  return Object.fromEntries(secrets.filter((secret) => secret.inAgentEnv).map(({ name }) => [name, placeholder(name)]));
}

/** `text` with every value (and its common encodings) turned into its placeholder. */
export function seal(text: string, secrets: readonly KnownSecret[] = knownSecrets()): string {
  if (!secrets.length) return text;
  return scrubSecrets(
    text,
    secrets.map(({ name, value }) => ({ value, replacement: placeholder(name) })),
  );
}

/** As `seal`, over bytes; returns the same array when nothing changed. */
export function sealBytes<T extends Uint8Array>(bytes: T, secrets: readonly KnownSecret[] = knownSecrets()): T {
  if (!secrets.length || !bytes.length) return bytes;
  const text = latin1(bytes);
  const sealed = seal(
    text,
    secrets.map((secret) => ({ ...secret, value: latin1(encoder.encode(secret.value)) })),
  );
  return sealed === text ? bytes : (fromLatin1(sealed) as unknown as T);
}

export interface OutgoingRequest<B extends string | Uint8Array = string | Uint8Array<ArrayBuffer>> {
  url: string;
  headers: Headers;
  body?: B;
}

/**
 * The request as it goes on the wire to its host: placeholders of keys allowed
 * there become values; values of keys that aren't become placeholders.
 * `withheld` names the keys whose placeholder stayed, because this host is not theirs.
 */
export function unsealRequest<B extends string | Uint8Array>(
  request: OutgoingRequest<B>,
  secrets: readonly KnownSecret[] = knownSecrets(),
): OutgoingRequest<B> & { withheld: KnownSecret[] } {
  if (!secrets.length) return { ...request, withheld: [] };
  let host = '';
  try {
    host = new URL(request.url).hostname;
  } catch {}
  const allowed = secrets.filter((secret) => host && hostAllowed(host, secret.hosts));
  const others = secrets.filter((secret) => !allowed.includes(secret));
  const withheld = new Set<KnownSecret>();
  const swap = (text: string, encode: (value: string) => string = (value) => value) => {
    let out = seal(text, others);
    for (const secret of others) if (out.includes(placeholder(secret.name))) withheld.add(secret);
    for (const secret of allowed) out = out.split(placeholder(secret.name)).join(encode(secret.value));
    return out;
  };

  const headers = new Headers();
  request.headers.forEach((value, name) => {
    const basic = /^basic\s+(\S+)$/i.exec(value);
    if (basic) {
      // curl -u user:$KEY: the placeholder is inside the base64.
      let decoded: string | undefined;
      try {
        decoded = atob(basic[1]);
      } catch {}
      if (decoded !== undefined) {
        const swapped = swap(decoded, (secret) => latin1(encoder.encode(secret)));
        headers.set(name, swapped === decoded ? value : `Basic ${btoa(swapped)}`);
        return;
      }
    }
    headers.set(name, swap(value));
  });

  let body = request.body;
  if (typeof body === 'string') body = swap(body) as B;
  else if (body?.length) {
    const text = latin1(body);
    const swapped = swap(text, (secret) => latin1(encoder.encode(secret)));
    if (swapped !== text) body = fromLatin1(swapped) as B;
  }

  return { url: swap(request.url, encodeURIComponent), headers, body, withheld: [...withheld] };
}

/** One line per key whose placeholder went to a host that isn't its own, for curl's stderr. */
export function withheldNote(withheld: readonly KnownSecret[]): string {
  return withheld
    .map((secret) =>
      secret.hosts.length
        ? `${secret.name} is only sent to ${secret.hosts.join(', ')}; this request carried its placeholder, not the key.`
        : `${secret.name} is not sent from the agent's shell; this request carried its placeholder, not the value.`,
    )
    .join('\n');
}
