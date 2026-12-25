import { getRunPodBalance, RunPodError } from '@/services/runpod';

const originalFetch = global.fetch;
afterEach(() => {
  global.fetch = originalFetch;
});

test('the RunPod key check uses only a read-only account query with credentials in the header', async () => {
  const request = jest
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ data: { myself: { clientBalance: 3.7 } } })));
  global.fetch = request;
  await expect(getRunPodBalance('test-key')).resolves.toBe(3.7);
  expect(request).toHaveBeenCalledTimes(1);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://api.runpod.io/graphql');
  expect(init.headers.Authorization).toBe('Bearer test-key');
  expect(JSON.parse(init.body)).toEqual({ query: 'query { myself { clientBalance } }' });
});

test('missing balances do not imply that the account has no credit', async () => {
  global.fetch = jest
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ data: { myself: { clientBalance: null } } })));
  await expect(getRunPodBalance('test-key')).resolves.toBeUndefined();
});

test('GraphQL refusals inside a 200 response are still reported as rejected keys', async () => {
  global.fetch = jest
    .fn()
    .mockResolvedValue(new Response(JSON.stringify({ errors: [{ message: 'Unauthenticated' }] })));
  await expect(getRunPodBalance('test-key')).rejects.toMatchObject({ status: 401, name: 'RunPodError' });
});

test('a temporary service failure leaves the key unverified', async () => {
  global.fetch = jest.fn().mockResolvedValue(new Response('', { status: 503 }));
  await expect(getRunPodBalance('test-key')).rejects.toBeInstanceOf(RunPodError);
});

test('no key sends no request', async () => {
  global.fetch = jest.fn();
  await expect(getRunPodBalance('')).rejects.toThrow(/API key/);
  expect(global.fetch).not.toHaveBeenCalled();
});
