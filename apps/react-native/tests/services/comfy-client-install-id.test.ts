// Cold starts recreate the store, client cache and WebSocket. Only the simulated disk survives.
import type { QueueItem } from '@/services/comfy-client';
import type { Server } from '@/features/server/types';
import { ownJobs, parseQueueItems, queueRowAction } from '@/features/generation/utils/queue-items';

const mockRead = jest.fn<Promise<string | null>, []>();
const mockWrite = jest.fn<Promise<void>, [string]>();
let mockServer: Server;
let mockNextId = 0;
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: (name: string) => (name === 'install-id-storage' ? mockRead() : Promise.resolve(null)),
  setItem: (name: string, value: string) => (name === 'install-id-storage' ? mockWrite(value) : Promise.resolve()),
}));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'generated-' + ++mockNextId }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: { getState: () => ({ servers: [mockServer] }), persist: { hasHydrated: () => true } },
}));
jest.mock('@/services/secrets/startup', () => ({ secretsReady: async () => {} }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: async () => {} }));
jest.mock('@/services/image-storage', () => ({}));
jest.mock('@/services/media-download', () => ({}));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
const mockScheme = jest.fn<Promise<string>, []>();
jest.mock('@/services/server-scheme', () => ({ resolveScheme: () => mockScheme() }));
jest.mock('@/services/network', () => ({
  buildServerUrl: async (_ssl: unknown, _host: string, _port: string, path: string) => path,
  fetchWithAuth: (path: string, _token: unknown, init: RequestInit) => mockHttp(path, init),
}));

const saved = 'existing-phone';
const encoded = (installId: string) => JSON.stringify({ state: { installId }, version: 0 });
const json = (data: unknown) => ({ ok: true, json: async () => data });
const row = (id: string, clientId?: string): QueueItem => [0, id, {}, clientId ? { client_id: clientId } : {}, []];
const submissions: QueueItem[] = [];
const actions: unknown[] = [];
const sockets: string[] = [];
async function mockHttp(path: string, init?: RequestInit) {
  if (path === '/prompt') {
    const { prompt_id, client_id } = JSON.parse(String(init?.body));
    submissions.push(row(prompt_id, client_id));
    return json({ prompt_id });
  }
  if (path === '/system_stats') return json({ system: { comfyui_version: '0.3.60' } });
  if (path === '/queue' && !init?.method)
    return json({
      queue_running: [row('running-elsewhere', 'comfy-portal-other-1')],
      queue_pending: [
        row('waiting-elsewhere', 'comfy-portal-other-2'),
        row('another-phone', 'comfy-portal-another-1'),
        ...submissions,
      ],
    });
  if (path === '/interrupt' || path === '/queue') {
    actions.push([path, JSON.parse(String(init?.body))]);
    return json({});
  }
  if (path.startsWith('/history/')) return json({});
  throw new Error('Unexpected request');
}

class Socket {
  static OPEN = 1;
  readyState = 0;
  onopen?: () => void;
  receive?: (event: { data: string }) => void;
  constructor(url: string) {
    const sid = new URL(url).searchParams.get('clientId')!;
    sockets.push(sid);
    void Promise.resolve().then(() => {
      this.readyState = Socket.OPEN;
      this.onopen?.();
      this.receive?.({ data: JSON.stringify({ type: 'status', data: { sid } }) });
    });
  }
  addEventListener(_type: string, receive: Socket['receive']) {
    this.receive = receive;
  }
  close() {
    this.readyState = 3;
  }
}

function coldStart() {
  let store!: typeof import('@/store/install-id');
  let recovery!: typeof import('@/features/generation/services/job-recovery');
  let diagnostics!: typeof import('@/utils/diagnostics');
  jest.isolateModules(() => {
    store = jest.requireActual('@/store/install-id');
    recovery = jest.requireActual('@/features/generation/services/job-recovery');
    diagnostics = jest.requireActual('@/utils/diagnostics');
  });
  const client = recovery.getClient(mockServer);
  return { store, recovery, client, diagnostics };
}

function delayRead() {
  let release!: (value: string | null) => void;
  const pending = new Promise<string | null>((resolve) => {
    release = resolve;
  });
  mockRead.mockReturnValueOnce(pending);
  return release;
}

const realSocket = global.WebSocket;
beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockScheme.mockReset().mockResolvedValue('http');
  mockRead.mockReset().mockResolvedValue(encoded(saved));
  mockWrite.mockReset().mockResolvedValue(undefined);
  mockServer = { id: 's', host: 'studio.invalid', port: 8188, useSSL: 'Never', name: 'Studio', status: 'online' };
  global.WebSocket = Socket as unknown as typeof WebSocket;
  submissions.length = 0;
  actions.length = 0;
  sockets.length = 0;
});
afterEach(() => {
  global.WebSocket = realSocket;
  jest.restoreAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('a client cached before storage recovery submits a manageable Run job among three read-only rows', async () => {
  const restore = delayRead();
  const { store, client, recovery, diagnostics } = coldStart();
  restore(encoded(saved));
  await jest.advanceTimersByTimeAsync(0);
  expect(store.getInstallId() === saved).toBe(true);
  expect(mockWrite).not.toHaveBeenCalled();
  expect(recovery.getClient(mockServer) === client).toBe(true);
  expect(await client.ensureLive()).toBe(true);
  const { completion } = await client.submitPrompt({}, 'run', {});
  const result = completion.catch(() => {});
  const items = parseQueueItems(await client.getQueue(), store.getInstallId());
  const own = ownJobs(items);
  expect(own).toMatchObject({ pendingIds: ['run'], count: 1, others: 3 });
  expect(items.map((item) => queueRowAction(item, { ok: true }).kind)).toEqual(['none', 'none', 'none', 'remove']);
  expect(submissions.length).toBe(1);
  expect(sockets.length).toBe(1);
  expect(sockets[0] === submissions[0][3].client_id).toBe(true);
  expect(sockets[0] === client.getClientId()).toBe(true);
  await recovery.deleteQueuedJobs(mockServer, own.pendingIds);
  expect(actions).toEqual([['/queue', { delete: ['run'] }]]);
  expect(diagnostics.diagnosticsText().includes(saved)).toBe(false);
  client.disconnect();
  await result;
});

test('an Agent HTTP submission cannot publish the temporary identifier before storage answers', async () => {
  const restore = delayRead();
  const { store, client } = coldStart();
  const post = client.queuePrompt({}, 'agent');
  await jest.advanceTimersByTimeAsync(200);
  const early = submissions.length;
  restore(encoded(saved));
  await post;
  expect(early).toBe(0);
  expect(sockets.length).toBe(0);
  expect(submissions.length).toBe(1);
  expect(ownJobs(parseQueueItems(await client.getQueue(), store.getInstallId())).pendingIds).toEqual(['agent']);
});

test('connecting, submitting and resuming use the same restored installation with fresh socket suffixes', async () => {
  const restore = delayRead();
  const { store, client } = coldStart();
  const connecting = Promise.all([client.connect(), client.connect(), client.queuePrompt({}, 'first')]);
  await jest.advanceTimersByTimeAsync(90);
  const early = [sockets.length, submissions.length];
  restore(encoded(saved));
  await connecting;
  client.suspend();
  await client.resume();
  await client.queuePrompt({}, 'second');
  const items = parseQueueItems(await client.getQueue(), store.getInstallId());
  expect(early).toEqual([0, 0]);
  expect(ownJobs(items)).toMatchObject({ pendingIds: ['first', 'second'], others: 3 });
  expect(sockets.length).toBe(2);
  expect(sockets[0] !== sockets[1]).toBe(true);
  expect(submissions.map((job, index) => job[3].client_id === sockets[index])).toEqual([true, true]);
  expect(mockRead).toHaveBeenCalledTimes(1);
  client.disconnect();
});

test('first launch writes once before using the ID, and restart recognizes jobs on the previous connection', async () => {
  mockRead.mockResolvedValueOnce(null);
  let finish!: () => void;
  mockWrite.mockImplementationOnce(
    () =>
      new Promise<void>((done) => {
        finish = done;
      }),
  );
  const first = coldStart();
  const opening = Promise.all([first.client.connect(), first.client.queuePrompt({}, 'previous')]);
  await jest.advanceTimersByTimeAsync(0);
  expect(mockWrite).toHaveBeenCalledTimes(1);
  expect([sockets.length, submissions.length]).toEqual([0, 0]);
  const value = mockWrite.mock.calls[0][0];
  finish();
  await opening;
  expect(value === encoded(first.store.getInstallId())).toBe(true);
  first.client.disconnect();
  mockRead.mockResolvedValueOnce(value);
  const second = coldStart();
  await second.client.queuePrompt({}, 'new');
  const items = parseQueueItems(await second.client.getQueue(), second.store.getInstallId());
  expect(ownJobs(items).pendingIds).toEqual(['previous', 'new']);
  expect(first.store.getInstallId() === second.store.getInstallId()).toBe(true);
  expect(mockWrite).toHaveBeenCalledTimes(1);
  expect(mockRead).toHaveBeenCalledTimes(2);
});

test.each(['rejected', 'unreadable', 'timeout', 'write failure'])(
  'an unavailable install record (%s) leaves one stable session identity',
  async (problem) => {
    let late: ReturnType<typeof delayRead> | undefined;
    if (problem === 'rejected') mockRead.mockRejectedValueOnce(new Error('unreadable'));
    if (problem === 'unreadable') mockRead.mockResolvedValueOnce('{');
    if (problem === 'timeout') late = delayRead();
    if (problem === 'write failure') {
      mockRead.mockResolvedValueOnce(null);
      mockWrite.mockRejectedValueOnce(new Error('no space'));
    }
    const { client, store, diagnostics } = coldStart();
    const task = Promise.all([client.connect(), client.queuePrompt({}, 'job')]);
    if (problem === 'timeout') {
      await jest.advanceTimersByTimeAsync(4999);
      expect([sockets.length, submissions.length]).toEqual([0, 0]);
    }
    await jest.advanceTimersByTimeAsync(problem === 'timeout' ? 1 : 0);
    await task;
    const session = store.getInstallId();
    late?.(encoded(saved));
    await jest.advanceTimersByTimeAsync(0);
    expect(Boolean(session) && session !== saved && store.getInstallId() === session).toBe(true);
    expect(mockWrite).toHaveBeenCalledTimes(problem === 'write failure' ? 1 : 0);
    expect(sockets.length).toBe(1);
    expect(submissions.length).toBe(1);
    expect(submissions[0][3].client_id === sockets[0]).toBe(true);
    const items = parseQueueItems(await client.getQueue(), store.getInstallId());
    expect(ownJobs(items)).toMatchObject({ pendingIds: ['job'], others: 3 });
    expect(items.map((item) => queueRowAction(item, { ok: true }).kind)).toEqual(['none', 'none', 'none', 'remove']);
    expect(diagnostics.diagnosticsText().includes(session)).toBe(false);
    expect(JSON.stringify(jest.mocked(console.log).mock.calls).includes(session)).toBe(false);
    client.disconnect();
    if (problem === 'timeout') {
      // The late record was left on disk and becomes authoritative on the next launch.
      const restarted = coldStart();
      await restarted.store.installIdReady;
      expect(restarted.store.getInstallId() === saved).toBe(true);
      expect(mockWrite).not.toHaveBeenCalled();
      expect(submissions.length).toBe(1);
    }
  },
);

test('an old connection changed during restoration cannot connect or post, even with a cached client', async () => {
  const restore = delayRead();
  const { client, recovery, store } = coldStart();
  const attempts = Promise.allSettled([client.connect(), client.queuePrompt({}, 'stale')]);
  await jest.advanceTimersByTimeAsync(0);
  mockServer = { ...mockServer, host: 'replacement.invalid', tokenSlot: 'second' };
  const fresh = recovery.getClient(mockServer);
  restore(encoded(saved));
  expect((await attempts).map((entry) => entry.status)).toEqual(['rejected', 'rejected']);
  expect([sockets.length, submissions.length]).toEqual([0, 0]);
  await fresh.connect();
  await fresh.queuePrompt({}, 'replacement');
  expect(ownJobs(parseQueueItems(await fresh.getQueue(), store.getInstallId())).pendingIds).toEqual(['replacement']);
  expect([sockets.length, submissions.length]).toEqual([1, 1]);
  fresh.disconnect();
});

test('a slow socket scheme and concurrent HTTP use the same connection ID with no second POST', async () => {
  let reply!: (scheme: string) => void;
  mockScheme.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        reply = resolve;
      }),
  );
  const { client } = coldStart();
  const opening = client.connect();
  await client.queuePrompt({}, 'direct');
  expect([sockets.length, submissions.length]).toEqual([0, 1]);
  reply('http');
  await opening;
  expect(submissions[0][3].client_id === sockets[0]).toBe(true);
  expect([sockets.length, submissions.length]).toEqual([1, 1]);
  client.disconnect();
});

test('a running job from the old socket is still stoppable by ID after reconnection', async () => {
  const { client, store } = coldStart();
  await client.connect();
  await client.queuePrompt({}, 'running');
  await client.reconnect('test');
  const items = parseQueueItems(
    {
      queue_running: [submissions[0]],
      queue_pending: [row('foreign', 'comfy-portal-other-3'), row('unknown')],
    },
    store.getInstallId(),
  );
  const own = ownJobs(items);
  expect(own).toMatchObject({ runningId: 'running', pendingIds: [], count: 1, others: 2 });
  expect(items.map((item) => queueRowAction(item, { ok: true }).kind)).toEqual(['stop', 'none', 'none']);
  if (own.runningId) await client.interrupt(own.runningId);
  expect(actions).toEqual([['/interrupt', { prompt_id: 'running' }]]);
  expect(submissions.length).toBe(1);
  client.disconnect();
});
