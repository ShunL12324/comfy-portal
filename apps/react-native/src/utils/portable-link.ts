/** A portable environment can be exported, sent to an Agent and reused on another machine.
 * Authentication lives in Keys & tokens. Ordinary version and file selectors are portable. */
export const LINK_CREDENTIAL_ERROR = 'Remove credentials from the link. Save download keys in Keys & tokens.';

const AUTH_PARAMETER =
  /^(?:(?:access|refresh|id|private|auth|api|hf)[_-]?)?token$|^(?:api[_-]?key|auth(?:orization)?|password|secret|signature|sig|x-(?:amz|goog)-(?:signature|credential|security-token))$/i;

export function hasLinkCredentials(input: string | URL): boolean {
  let url: URL;
  try {
    url = typeof input === 'string' ? new URL(input) : input;
  } catch {
    // Invalid URLs get their own field error.
    return false;
  }
  if (url.username || url.password) return true;
  const sensitive = (params: URLSearchParams) =>
    Array.from(params.keys()).some((key) => AUTH_PARAMETER.test(key.trim()));
  if (sensitive(url.searchParams)) return true;
  // Some sign-in links put access tokens after the fragment delimiter.
  const fragment = url.hash.slice(1);
  return fragment.includes('=') && sensitive(new URLSearchParams(fragment.slice(fragment.indexOf('?') + 1)));
}
