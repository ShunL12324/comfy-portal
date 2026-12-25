import { APICallError, RetryError } from 'ai';

/** The API call behind an error, looking through the SDK's retry wrapper. */
function apiCallError(cause: unknown): APICallError | undefined {
  const error = RetryError.isInstance(cause) ? cause.lastError : cause;
  return APICallError.isInstance(error) ? error : undefined;
}

/** The HTTP status a model provider answered with, when the error came from an API call. */
export const providerCallStatus = (cause: unknown): number | undefined => apiCallError(cause)?.statusCode;

/**
 * Plain copy for a failed model-provider call, by status, without echoing the
 * provider's response (which can be a long JSON body, or quote the request).
 * Undefined when the error isn't an API call failure with a status we know.
 */
export function providerCallErrorMessage(cause: unknown): string | undefined {
  return providerStatusMessage(providerCallStatus(cause));
}

export function providerStatusMessage(status?: number): string | undefined {
  if (status === undefined) return undefined;
  if (status === 401 || status === 403) return 'The provider rejected your credentials. Check configuration.';
  if (status === 404) return 'The model or endpoint was not found. Check configuration.';
  if (status === 402) return 'Your provider account is out of credit. Top it up, then try again.';
  if (status === 429) return 'The provider is busy or out of quota. Try again later.';
  if (status >= 500) return 'The provider is having trouble right now. Try again shortly.';
  return undefined;
}

/** For a one-off check such as "Test connection": known statuses in plain words, any other status by number. */
export function connectionTestErrorMessage(cause: unknown): string {
  const known = providerCallErrorMessage(cause);
  if (known) return known;
  const status = apiCallError(cause)?.statusCode;
  if (status !== undefined) return `The provider answered HTTP ${status}. Check configuration.`;
  return cause instanceof Error && cause.message ? cause.message : 'Connection test failed.';
}
