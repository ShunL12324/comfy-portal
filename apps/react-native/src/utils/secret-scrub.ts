/**
 * Finding a secret's value in text and replacing it, also where it was
 * encoded on the way: URL-encoded, JSON-escaped, or inside base64 (an HTTP
 * Basic header, a token pasted through `base64`). Used by the agent's sandbox
 * and by Sentry, so neither the model nor a crash report ever holds a key.
 */

/** Shorter values (a port, a flag) are too likely to appear by chance to be worth replacing. */
export const MIN_SECRET_LENGTH = 8;

export interface SecretReplacement {
  value: string;
  /** What stands in for the value, e.g. the sandbox's placeholder or `[redacted]`. */
  replacement: string;
}

const encoder = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Variants by value: the stored secrets change rarely, the text scrubbed against them on every log line. */
const variantCache = new Map<string, readonly string[]>();
/** More distinct values than any device holds; past it the cache starts over. */
const VARIANT_CACHE_LIMIT = 64;

/**
 * The forms a value takes in text, longest first. Base64 depends on where the
 * value starts in the encoded data, so each of the three alignments yields a
 * fragment; a match hides all but the one or two characters at its edges.
 * Computed once per value.
 */
export function secretVariants(value: string): readonly string[] {
  const cached = variantCache.get(value);
  if (cached) return cached;
  const variants = computeVariants(value);
  if (variantCache.size >= VARIANT_CACHE_LIMIT) variantCache.clear();
  variantCache.set(value, variants);
  return variants;
}

function computeVariants(value: string): string[] {
  if (value.length < MIN_SECRET_LENGTH) return [];
  const variants = new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)]);
  const bytes = encoder.encode(value);
  for (let shift = 0; shift < 3; shift++) {
    const aligned = bytes.subarray(shift, shift + Math.floor((bytes.length - shift) / 3) * 3);
    if (aligned.length < 6) continue;
    const fragment = base64(aligned);
    variants.add(fragment);
    variants.add(fragment.replace(/\+/g, '-').replace(/\//g, '_'));
  }
  return [...variants].sort((a, b) => b.length - a.length);
}

/** `text` with every form of every value replaced. */
export function scrubSecrets(text: string, secrets: readonly SecretReplacement[]): string {
  let out = text;
  for (const { value, replacement } of secrets)
    for (const variant of secretVariants(value)) if (out.includes(variant)) out = out.split(variant).join(replacement);
  return out;
}
