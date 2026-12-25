import { fetchWithRateLimitRetry, httpErrorMessage, providerMessage, retryDelayMs } from '@/services/provider-http';
import { getRunPodBalance } from '@/services/runpod';
import { verifyApiKey, VastError } from '@/services/vast';

const VAST_429 =
  '{"error":"HTTPTooManyRequests","msg":"API requests too frequent","retry_after":2,"limit":3.0,"remaining":0}';

const reply = (status: number, body: string, headers: Record<string, string> = {}) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name: string) => headers[name] ?? null },
    text: async () => body,
    json: async () => JSON.parse(body),
  }) as unknown as Response;

const originalFetch = global.fetch;
let warn: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  warn.mockRestore();
  global.fetch = originalFetch;
});

describe('retryDelayMs', () => {
  test('prefers Retry-After seconds, then an HTTP date, then the body', () => {
    expect(retryDelayMs('3', VAST_429, 0)).toBe(3000);
    expect(retryDelayMs('Thu, 01 Jan 2026 00:00:05 GMT', undefined, 0, Date.parse('2026-01-01T00:00:00Z'))).toBe(5000);
    expect(retryDelayMs(null, VAST_429, 0)).toBe(2000);
  });

  test('falls back to a growing default and caps every value', () => {
    expect(retryDelayMs(null, 'not json', 0)).toBe(1000);
    expect(retryDelayMs(null, undefined, 2)).toBe(4000);
    expect(retryDelayMs('86400', undefined, 0)).toBe(10_000);
    expect(retryDelayMs('Thu, 01 Jan 2020 00:00:00 GMT', undefined, 0)).toBe(0);
  });
});

describe('error wording', () => {
  test('a 429 or 5xx reads as plain words, never the body', () => {
    expect(httpErrorMessage('vast.ai', 429, VAST_429)).toBe('vast.ai is busy; try again in a moment.');
    expect(httpErrorMessage('vast.ai', 502, '<html>Bad gateway</html>')).toBe(
      'vast.ai is having trouble right now; try again shortly.',
    );
  });

  test("keeps the provider's human sentence and drops codes, JSON and HTML", () => {
    expect(httpErrorMessage('vast.ai', 400, '{"success":false,"msg":"insufficient credit for this offer"}')).toBe(
      'vast.ai: insufficient credit for this offer.',
    );
    expect(providerMessage('{"error":"HTTPTooManyRequests"}')).toBeUndefined();
    expect(providerMessage('{"msg":"{\\"nested\\": 1}"}')).toBeUndefined();
    expect(providerMessage('<html><body>Error</body></html>')).toBeUndefined();
    expect(httpErrorMessage('vast.ai', 400, '{"detail":[1,2]}')).toBe(
      'vast.ai could not complete the request (HTTP 400).',
    );
  });
});

describe('fetchWithRateLimitRetry', () => {
  test('waits as asked, then returns the first non-429 answer', async () => {
    const send = jest
      .fn()
      .mockResolvedValueOnce(reply(429, VAST_429))
      .mockResolvedValueOnce(reply(429, '', { 'Retry-After': '1' }))
      .mockResolvedValueOnce(reply(200, '{}'));
    const pending = fetchWithRateLimitRetry(send);
    await jest.advanceTimersByTimeAsync(1999);
    expect(send).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(send).toHaveBeenCalledTimes(2);
    await jest.advanceTimersByTimeAsync(1000);
    expect((await pending).status).toBe(200);
    expect(send).toHaveBeenCalledTimes(3);
  });

  test('gives up after a bounded number of retries', async () => {
    const send = jest.fn(async () => reply(429, VAST_429));
    const pending = fetchWithRateLimitRetry(send, 2);
    await jest.advanceTimersByTimeAsync(10_000);
    expect((await pending).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(3);
  });

  test('does not retry other failures', async () => {
    const send = jest.fn(async () => reply(500, 'boom'));
    expect((await fetchWithRateLimitRetry(send)).status).toBe(500);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('provider clients', () => {
  test('vast retries a 429 and succeeds', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(reply(429, VAST_429))
      .mockResolvedValueOnce(reply(200, '{"email": "test@example.com", "credit": 10}')) as unknown as typeof fetch;
    const pending = verifyApiKey('key');
    await jest.advanceTimersByTimeAsync(2000);
    await expect(pending).resolves.toEqual({ email: 'test@example.com', balance: 10 });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('vast surfaces a persistent 429 without logging account data', async () => {
    global.fetch = jest.fn(async () => reply(429, VAST_429)) as unknown as typeof fetch;
    const pending = verifyApiKey('key');
    const settled = expect(pending).rejects.toThrow(new VastError('Vast.ai is busy; try again in a moment.'));
    await jest.advanceTimersByTimeAsync(30_000);
    await settled;
    expect(global.fetch).toHaveBeenCalledTimes(4);
    expect(warn).not.toHaveBeenCalled();
  });

  test('RunPod retries a 429 and words a persistent one plainly', async () => {
    global.fetch = jest.fn(async () => reply(429, '')) as unknown as typeof fetch;
    const pending = getRunPodBalance('key');
    const settled = expect(pending).rejects.toThrow('RunPod is busy; try again in a moment.');
    await jest.advanceTimersByTimeAsync(30_000);
    await settled;
    expect(global.fetch).toHaveBeenCalledTimes(4);
  });
});
