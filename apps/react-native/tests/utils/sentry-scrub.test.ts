import { scrubSentryData, scrubText } from '@/utils/sentry-scrub';

const STORED = ['fake-vast-key-0001', 'hf_fakefakefake'];

test('token= and other credential parameters are stripped from URLs', () => {
  expect(scrubText('ws://10.0.0.2:8188/ws?clientId=abc&token=fake-comfy-token', STORED)).toBe(
    'ws://10.0.0.2:8188/ws?clientId=abc&token=[redacted]',
  );
  expect(scrubText('GET https://h.test/view?filename=a.png&token=t1&type=output and ?api_key=k2', STORED)).toBe(
    'GET https://h.test/view?filename=a.png&token=[redacted]&type=output and ?api_key=[redacted]',
  );
});

test('Authorization values are stripped wherever they are quoted', () => {
  expect(scrubText('curl -H "Authorization: Bearer abcdefgh12345678"', STORED)).toBe(
    'curl -H "Authorization: Bearer [redacted]"',
  );
  expect(scrubText('Basic dXNlcjpwYXNzd29yZA==', STORED)).toBe('Basic [redacted]');
});

test('stored secret values are stripped, also URL-encoded or in base64', () => {
  expect(scrubText('vast said no to fake-vast-key-0001', STORED)).toBe('vast said no to [redacted]');
  expect(scrubText(`x=${encodeURIComponent('hf_fakefakefake')}`, STORED)).toBe('x=[redacted]');
  expect(scrubText(btoa(':fake-vast-key-0001'), STORED)).toContain('[redacted]');
});

test('an event is scrubbed throughout: request, headers, exception, breadcrumbs, extra', () => {
  const event = {
    message: 'failed with fake-vast-key-0001',
    request: {
      url: 'https://h.test/prompt?token=fake-comfy-token',
      headers: { Authorization: 'Bearer anything-at-all', Accept: 'application/json', Cookie: 'sid=1' },
    },
    exception: { values: [{ type: 'Error', value: 'HTTP 401 for hf_fakefakefake' }] },
    breadcrumbs: [{ category: 'xhr', data: { url: 'https://h.test/view?token=t9', status_code: 200 } }],
    extra: { vastApiKey: 'short', count: 3, nested: { deeper: ['token=x then hf_fakefakefake'] } },
  };
  const scrubbed = scrubSentryData(event, STORED)!;
  expect(JSON.stringify(scrubbed)).not.toMatch(
    /fake-vast-key-0001|hf_fakefakefake|fake-comfy-token|anything-at-all|t9/,
  );
  expect(scrubbed.request.headers).toEqual({
    Authorization: '[redacted]',
    Accept: 'application/json',
    Cookie: '[redacted]',
  });
  expect(scrubbed.extra.vastApiKey).toBe('[redacted]');
  expect(scrubbed.extra.count).toBe(3);
  expect(scrubbed.breadcrumbs[0].data.status_code).toBe(200);
  // The original is left alone.
  expect(event.request.headers.Authorization).toBe('Bearer anything-at-all');
});

test('a breadcrumb is scrubbed, and a cycle does not hang it', () => {
  const data: Record<string, unknown> = { url: 'https://h.test/ws?token=t1' };
  data.self = data;
  const scrubbed = scrubSentryData({ category: 'fetch', message: 'GET ?token=t2', data }, STORED)!;
  expect(scrubbed.message).toBe('GET ?token=[redacted]');
  expect((scrubbed.data as Record<string, unknown>).url).toBe('https://h.test/ws?token=[redacted]');
});

test('an object shared by two branches is scrubbed in both, and an Error becomes scrubbed text', () => {
  const shared = { url: 'https://h.test/?token=t3' };
  const scrubbed = scrubSentryData({ a: shared, b: [shared], error: new Error('bad hf_fakefakefake') }, STORED)!;
  expect(scrubbed.a.url).toBe('https://h.test/?token=[redacted]');
  expect(scrubbed.b[0].url).toBe('https://h.test/?token=[redacted]');
  expect(scrubbed.error).toBe('Error: bad [redacted]');
});
