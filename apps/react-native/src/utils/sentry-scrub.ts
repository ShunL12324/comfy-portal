import { scrubSecrets } from './secret-scrub';

/**
 * What Sentry may record, with credentials taken out.
 *
 * Sentry's default breadcrumbs keep request URLs, and ComfyUI's token rides in
 * `?token=` on the WebSocket and `/view` URLs; errors and console lines can
 * quote a header or a key. Every string in an event, breadcrumb or log goes
 * through `scrubText`, and fields named like credentials are dropped whole.
 */

const REDACTED = '[redacted]';
/** Query parameters that carry a credential. */
const QUERY_SECRET = /([?&;](?:token|access_token|refresh_token|api_key|apikey|key|password|secret)=)[^&#;\s"'<>]*/gi;
/** An Authorization value quoted anywhere: a header dump, a curl line, an error message. */
const AUTH_VALUE = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/g;
/** Fields whose string value is a credential, whatever it looks like: headers, `vastApiKey`, `token`. */
const SECRET_FIELD = /authorization|cookie|api[-_]?key|token|password|secret/i;
/** Deeper than any event Sentry builds; a bound on the work for odd data. */
const MAX_DEPTH = 12;

/** `text` without known secret values (in their common encodings), `token=` style parameters or auth values. */
export function scrubText(text: string, values: readonly string[]): string {
  return scrubSecrets(
    text,
    values.map((value) => ({ value, replacement: REDACTED })),
  )
    .replace(QUERY_SECRET, `$1${REDACTED}`)
    .replace(AUTH_VALUE, `$1 ${REDACTED}`);
}

/** `ancestors`: the objects above this one, so a cycle ends while an object shared by two branches is scrubbed in both. */
function scrub(value: unknown, values: readonly string[], depth: number, ancestors: Set<object>): unknown {
  if (typeof value === 'string') return scrubText(value, values);
  if (!value || typeof value !== 'object') return value;
  // A cycle or runaway depth: cut it rather than send an unscrubbed branch.
  if (depth > MAX_DEPTH || ancestors.has(value)) return undefined;
  if (value instanceof Error) return scrubText(`${value.name}: ${value.message}`, values);
  const isArray = Array.isArray(value);
  // Plain data only; anything else (a Date, a class instance) is kept as it is.
  const prototype = Object.getPrototypeOf(value);
  if (!isArray && prototype !== Object.prototype && prototype !== null) return value;
  ancestors.add(value);
  try {
    if (isArray) return value.map((item) => scrub(item, values, depth + 1, ancestors));
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        typeof item === 'string' && SECRET_FIELD.test(key) ? REDACTED : scrub(item, values, depth + 1, ancestors),
      ]),
    );
  } finally {
    ancestors.delete(value);
  }
}

/**
 * A scrubbed copy of a Sentry event, breadcrumb or log. `values`: every secret the app holds now.
 * Returns null, so Sentry drops the item, if scrubbing fails: better no report than one with a key in it.
 */
export function scrubSentryData<T>(data: T, values: readonly string[]): T | null {
  try {
    return scrub(data, values, 0, new Set()) as T;
  } catch {
    return null;
  }
}
