import { verifyApiKey } from '@/services/vast';

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

test('the Vast key check only reads the current account and keeps the saved account summary', async () => {
  const request = jest
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ email: 'user@example.com', credit: 2.25 })));
  global.fetch = request;
  await expect(verifyApiKey('test-key')).resolves.toEqual({ email: 'user@example.com', balance: 2.25 });
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://console.vast.ai/api/v0/users/current/');
  expect(init.method).toBe('GET');
  expect(init.headers.Authorization).toBe('Bearer test-key');
  expect(init.body).toBeUndefined();
});

test.each([401, 403, 404])(
  'recognises a rejected account response (%s) without returning the response body',
  async (status) => {
    global.fetch = jest.fn().mockResolvedValue(new Response('sensitive provider detail', { status }));
    await expect(verifyApiKey('test-key')).rejects.toMatchObject({
      name: 'VastError',
      status,
      message: 'Vast.ai rejected the request — check the API key',
    });
  },
);

test('no key sends no request', async () => {
  global.fetch = jest.fn();
  await expect(verifyApiKey('')).rejects.toThrow(/API key/);
  expect(global.fetch).not.toHaveBeenCalled();
});
