import { createSandboxFetch } from '@/features/agent/sandbox/secure-fetch';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));

type Call = { url: string; init: RequestInit };

/** A scripted server: each URL answers with the given status, headers and body. */
function server(routes: Record<string, { status?: number; headers?: Record<string, string>; body?: string }>) {
  const calls: Call[] = [];
  const fetchImpl = jest.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const route = routes[url];
    if (!route) throw new TypeError(`Network request failed: ${url}`);
    return new Response(route.body ?? '', { status: route.status ?? 200, headers: route.headers });
  });
  return { calls, fetchImpl: fetchImpl as never };
}

const text = (body: Uint8Array) => new TextDecoder().decode(body);

test('redirects are followed hop by hop with every hop recorded, like curl -L -D', async () => {
  const { calls, fetchImpl } = server({
    'https://a.test/start': { status: 302, headers: { location: '/next' } },
    'https://a.test/next': { status: 301, headers: { location: 'https://b.test/final' } },
    'https://b.test/final': { body: 'done', headers: { 'content-type': 'text/plain' } },
  });
  const result = await createSandboxFetch({ fetchImpl })('https://a.test/start', { followRedirects: true });
  expect(text(result.body)).toBe('done');
  expect(result.url).toBe('https://b.test/final');
  expect(result.redirectChain?.map((hop) => hop.status)).toEqual([302, 301]);
  expect(calls.every((call) => call.init.redirect === 'manual')).toBe(true);
});

test('without -L the redirect itself is the answer', async () => {
  const { fetchImpl } = server({ 'https://a.test/x': { status: 302, headers: { location: '/y' } } });
  const result = await createSandboxFetch({ fetchImpl })('https://a.test/x');
  expect(result.status).toBe(302);
  expect(result.headers.location).toBe('/y');
  expect(result.redirectChain).toBeUndefined();
});

test('303 turns a POST into a GET and credentials stay on their origin', async () => {
  const { calls, fetchImpl } = server({
    'https://a.test/form': { status: 303, headers: { location: 'https://b.test/done' } },
    'https://b.test/done': { body: 'ok' },
  });
  await createSandboxFetch({ fetchImpl })('https://a.test/form', {
    method: 'POST',
    body: 'x=1',
    headers: { authorization: 'Bearer secret', 'content-type': 'application/x-www-form-urlencoded' },
    followRedirects: true,
  });
  expect(calls[0].init.method).toBe('POST');
  expect(calls[0].init.body).toBe('x=1');
  expect(calls[1].init.method).toBe('GET');
  expect(calls[1].init.body).toBeUndefined();
  expect(new Headers(calls[1].init.headers).get('authorization')).toBeNull();
});

test('a redirect loop stops at the limit', async () => {
  const { fetchImpl } = server({ 'https://a.test/loop': { status: 302, headers: { location: '/loop' } } });
  await expect(
    createSandboxFetch({ fetchImpl, maxRedirects: 3 })('https://a.test/loop', { followRedirects: true }),
  ).rejects.toThrow('Maximum (3) redirects followed');
});

test('oversized responses are refused instead of filling memory', async () => {
  const { fetchImpl } = server({ 'https://a.test/big': { body: 'x'.repeat(2048) } });
  await expect(createSandboxFetch({ fetchImpl, maxResponseSize: 1024 })('https://a.test/big')).rejects.toThrow(
    'larger than 1024 bytes',
  );
});

test('a stalled server times out with curl’s wording', async () => {
  const fetchImpl = jest.fn(
    (_url: string, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')))),
  );
  await expect(
    createSandboxFetch({ fetchImpl: fetchImpl as never, timeoutMs: 50 })('https://a.test/slow'),
  ).rejects.toThrow('Operation timed out after 50 ms');
});

test('each hop carries a key only to its own host, and a key coming back turns into its placeholder', async () => {
  const secrets = [{ name: 'VAST_API_KEY', value: 'fake-vast-0001', hosts: ['console.vast.ai'], inAgentEnv: true }];
  const { calls, fetchImpl } = server({
    'https://console.vast.ai/api/v0/x/?api_key=fake-vast-0001': {
      status: 302,
      // A redirect that would hand the key to another host.
      headers: { location: 'https://cdn.test/file?api_key=fake-vast-0001' },
    },
    'https://cdn.test/file?api_key=cp-secret-VAST_API_KEY-sealed': {
      body: '{"echo":"fake-vast-0001"}',
      headers: { 'x-echo': 'Bearer fake-vast-0001' },
    },
  });
  const result = await createSandboxFetch({ fetchImpl, secrets: () => secrets })(
    'https://console.vast.ai/api/v0/x/?api_key=cp-secret-VAST_API_KEY-sealed',
    { headers: { 'x-key': 'cp-secret-VAST_API_KEY-sealed' }, followRedirects: true },
  );
  expect(calls.map((call) => call.url)).toEqual([
    'https://console.vast.ai/api/v0/x/?api_key=fake-vast-0001',
    'https://cdn.test/file?api_key=cp-secret-VAST_API_KEY-sealed',
  ]);
  expect(new Headers(calls[0].init.headers).get('x-key')).toBe('fake-vast-0001');
  expect(new Headers(calls[1].init.headers).get('x-key')).toBe('cp-secret-VAST_API_KEY-sealed');
  expect(result.redirectChain?.[0].headers.location).toBe(
    'https://cdn.test/file?api_key=cp-secret-VAST_API_KEY-sealed',
  );
  expect(result.url).toBe('https://cdn.test/file?api_key=cp-secret-VAST_API_KEY-sealed');
  expect(text(result.body)).toBe('{"echo":"cp-secret-VAST_API_KEY-sealed"}');
  expect(result.headers['x-echo']).toBe('Bearer cp-secret-VAST_API_KEY-sealed');
});
