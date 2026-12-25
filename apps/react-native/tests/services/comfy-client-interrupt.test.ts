/**
 * Stop reaches only the job it names. A body-less `POST /interrupt` stops whatever the server is running,
 * which a stale queue list could make another device's run.
 */
import { ComfyClient, targetedInterruptSupport, TARGETED_INTERRUPT_MIN_VERSION } from '@/services/comfy-client';
import { fetchWithAuth } from '@/services/network';

jest.mock('@/store/install-id', () => ({ getInstallId: () => 'test' }));
jest.mock('@/services/network', () => ({
  buildServerUrl: jest.fn(
    async (_ssl: unknown, host: string, port: string, path: string) => `http://${host}:${port}${path}`,
  ),
  fetchWithAuth: jest.fn(),
}));
jest.mock('@/services/server-scheme', () => ({ resolveScheme: jest.fn() }));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('@/services/media-download', () => ({ downloadToCache: jest.fn() }));
jest.mock('@/utils/diagnostics', () => ({ diag: jest.fn(), redactUrl: (url: string) => url }));

const fetchMock = fetchWithAuth as jest.MockedFunction<typeof fetchWithAuth>;

const json = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

/** Answers `/system_stats` with this version and every other request with `other`. */
function serve(version: string | undefined, other: Response = json(null)) {
  fetchMock.mockImplementation(async (url: string) =>
    url.includes('/system_stats') ? json({ system: version === undefined ? {} : { comfyui_version: version } }) : other,
  );
}

const interruptCalls = () => fetchMock.mock.calls.filter(([url]) => url.includes('/interrupt'));

beforeEach(() => fetchMock.mockReset());

test('stop names its prompt in the interrupt body, never an empty global one', async () => {
  serve('0.3.60');
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  await client.interrupt('prompt-a');
  expect(interruptCalls()).toHaveLength(1);
  const [url, , init] = interruptCalls()[0];
  expect(url).toBe('http://test:8188/interrupt');
  expect(init?.method).toBe('POST');
  expect(JSON.parse(String(init?.body))).toEqual({ prompt_id: 'prompt-a' });
});

test('a server too old to honour prompt_id gets no interrupt at all', async () => {
  serve('0.3.56');
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  await expect(client.interrupt('prompt-a')).rejects.toThrow('needs ComfyUI 0.3.57 or newer; this server runs 0.3.56');
  expect(interruptCalls()).toHaveLength(0);
});

test('a server whose version is unknown or unreadable gets no interrupt either', async () => {
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  serve(undefined);
  await expect(client.interrupt('prompt-a')).rejects.toThrow("doesn't report its version");
  fetchMock.mockImplementation(async () => json(null, 500));
  await expect(client.interrupt('prompt-a')).rejects.toThrow("Couldn't read this server's ComfyUI version");
  expect(interruptCalls()).toHaveLength(0);
});

test('a failed interrupt rejects, so the caller keeps the job as it was', async () => {
  serve('0.3.60', json(null, 502));
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  await expect(client.interrupt('prompt-a')).rejects.toThrow('HTTP 502');
});

test('a failed queue removal rejects too', async () => {
  fetchMock.mockResolvedValue(json(null, 500));
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  await expect(client.deleteQueueItems(['prompt-a'])).rejects.toThrow('HTTP 500');
});

test('versions from 0.3.57 on can stop a single job', () => {
  expect(TARGETED_INTERRUPT_MIN_VERSION).toBe('0.3.57');
  for (const version of ['0.3.57', '0.3.60', 'v0.3.75', '0.4.0', '0.48.2', '1.0', '0.3.57-12-gabcdef']) {
    expect(targetedInterruptSupport(version)).toEqual({ ok: true });
  }
  for (const version of ['0.3.56', '0.3.4', '0.2.99', 'v0.3.40']) {
    expect(targetedInterruptSupport(version)).toMatchObject({ ok: false });
  }
  expect(targetedInterruptSupport(undefined)).toMatchObject({ ok: false });
  expect(targetedInterruptSupport('nightly')).toMatchObject({ ok: false });
});

test('stopping one job ends only that job’s wait, not every tracked one', async () => {
  serve('0.3.60');
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  const resolved: Record<string, unknown> = {};
  const tracked = (client as any).trackedPrompts as Map<string, unknown>;
  for (const promptId of ['prompt-a', 'prompt-b']) {
    tracked.set(promptId, { promptId, resolve: (result: unknown) => (resolved[promptId] = result) });
  }
  await client.interrupt('prompt-a');
  expect(resolved).toEqual({ 'prompt-a': { success: false, error: 'Cancelled', aborted: true } });
  expect(tracked.has('prompt-b')).toBe(true);
});

function waiting() {
  const client = new ComfyClient({ host: 'test', port: '8188', useSSL: 'Never' });
  const tracked = (client as any).trackedPrompts as Map<string, unknown>;
  const resolve = jest.fn();
  tracked.set('one', { promptId: 'one', resolve });
  const interrupt = () =>
    (client as any).handleMessage({
      data: JSON.stringify({ type: 'execution_interrupted', data: { prompt_id: 'one' } }),
    });
  return { client, tracked, resolve, interrupt };
}
test.each(['history', 'socket'])('a remote interruption is retryable through %s', (how) => {
  const { client, resolve, interrupt } = waiting();
  if (how === 'socket') interrupt();
  else
    (client as any).resolveFromHistory('one', {
      status: { status_str: 'error', messages: [['execution_interrupted', {}]] },
    });
  expect(resolve).toHaveBeenCalledWith({ success: false, error: 'Generation interrupted' });
});
test('a live stop stays quiet even when its socket event precedes HTTP and does not cancel a replacement', async () => {
  const { client, tracked, resolve, interrupt } = waiting();
  const later = jest.fn();
  fetchMock.mockImplementation(async (url: string) => {
    if (url.includes('/system_stats')) return json({ system: { comfyui_version: '0.3.60' } });
    interrupt();
    tracked.set('one', { promptId: 'one', resolve: later });
    return json(null);
  });
  await client.interrupt('one');
  expect(resolve).toHaveBeenCalledWith({ success: false, error: 'Cancelled', aborted: true });
  expect(later).not.toHaveBeenCalled();
  expect(tracked.has('one')).toBe(true);
});
test('a rejected local stop cannot suppress a later remote failure', async () => {
  const { client, resolve, interrupt } = waiting();
  serve('0.3.60', json(null, 502));
  await expect(client.interrupt('one')).rejects.toThrow('HTTP 502');
  interrupt();
  expect(resolve).toHaveBeenCalledWith({ success: false, error: 'Generation interrupted' });
});
