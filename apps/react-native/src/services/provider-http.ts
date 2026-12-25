/**
 * Shared HTTP handling for the cloud providers' REST clients (vast, RunPod).
 *
 * Two jobs: back off and retry when a provider rate-limits us, and turn a
 * failed response into a sentence a person can read. The raw response body is
 * for the logs only; it never reaches a toast.
 */

/** Retries after the first attempt. vast allows a few requests per second, so three is plenty. */
export const RATE_LIMIT_RETRIES = 3;
/** When the provider doesn't say how long to wait. */
const DEFAULT_RETRY_MS = 1_000;
/** Longer than this and the user is better off seeing the message and trying later. */
const MAX_RETRY_MS = 10_000;

/**
 * How long a 429 asks us to wait, in milliseconds: the `Retry-After` header
 * (seconds or an HTTP date), else a `retry_after` field in a JSON body (vast
 * sends seconds there), else a short default that grows with each attempt.
 * Always capped, so a hostile or broken value can't park a request for hours.
 */
export function retryDelayMs(
  header: string | null | undefined,
  body: string | undefined,
  attempt: number,
  now = Date.now(),
): number {
  const fromHeader = parseRetryAfterHeader(header, now);
  const fromBody = fromHeader === undefined ? parseRetryAfterBody(body) : undefined;
  const delay = fromHeader ?? fromBody ?? DEFAULT_RETRY_MS * 2 ** attempt;
  return Math.min(Math.max(delay, 0), MAX_RETRY_MS);
}

function parseRetryAfterHeader(header: string | null | undefined, now: number): number | undefined {
  const value = header?.trim();
  if (!value) return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : date - now;
}

function parseRetryAfterBody(body: string | undefined): number | undefined {
  const seconds = parseJsonObject(body)?.retry_after;
  return typeof seconds === 'number' && Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

function parseJsonObject(body: string | undefined): Record<string, unknown> | undefined {
  if (!body) return undefined;
  try {
    const value = JSON.parse(body);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The provider's own explanation, when it sent one meant for people: vast puts
 * sentences like "the ssh key already exists on this account" in `msg`. Codes
 * (`HTTPTooManyRequests`), JSON, HTML pages and anything long are dropped.
 */
export function providerMessage(body: string | undefined): string | undefined {
  const json = parseJsonObject(body);
  if (!json) return undefined;
  for (const key of ['msg', 'message', 'error_msg', 'error']) {
    const value = json[key];
    if (typeof value !== 'string') continue;
    const text = value.trim();
    if (text.length >= 4 && text.length <= 160 && /\s/.test(text) && !/[{}<>]/.test(text)) return text;
  }
  return undefined;
}

/** Plain wording for a failed response; the body only contributes a human-readable `msg`. */
export function httpErrorMessage(provider: string, status: number, body?: string): string {
  if (status === 429) return `${provider} is busy; try again in a moment.`;
  if (status >= 500) return `${provider} is having trouble right now; try again shortly.`;
  const message = providerMessage(body);
  if (message) return `${provider}: ${message.replace(/[.\s]+$/, '')}.`;
  return `${provider} could not complete the request (HTTP ${status}).`;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `send` and, while it answers 429, waits as asked and sends again, at
 * most `RATE_LIMIT_RETRIES` more times. Returns the last response, whatever
 * its status, with its body unread; the caller decides what a failure means.
 */
export async function fetchWithRateLimitRetry(
  send: () => Promise<Response>,
  retries = RATE_LIMIT_RETRIES,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await send();
    if (response.status !== 429 || attempt >= retries) return response;
    const body = await response.text().catch(() => undefined);
    await sleep(retryDelayMs(response.headers?.get('Retry-After'), body, attempt));
  }
}
