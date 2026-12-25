import { fetch as expoFetch } from 'expo/fetch';
import * as recovery from '@/features/generation/services/job-recovery';
import { showToast } from '@/utils/toast';
import { diag } from '@/utils/diagnostics';
import {
  getPendingJobs,
  usePendingJobsStore,
  pendingJobStorage,
} from '@/features/generation/stores/pending-jobs-store';
import { ownJobs, parseQueueItems, visiblePendingJobs } from '@/features/generation/utils/queue-items';
import { useServersStore } from '@/features/server/stores/server-store';
import { startNodeSettings } from '@/features/workflow/stores/node-display-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { downloadToCache } from '@/services/media-download';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { route } from '@/features/agent/sandbox/commands/portal/core';
import { workflowCommands } from '@/features/agent/sandbox/commands/portal/workflow';
import { shell } from './run';

jest.mock('@/utils/uuid', () => {
  let id = 0;
  return { generateUUID: () => `00000000-0000-4000-8000-${String(++id).padStart(12, '0')}` };
});
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
jest.mock('@/utils/diagnostics', () => ({ diag: jest.fn() }));
jest.mock('@/services/secrets/startup', () => ({ secretsReady: async () => {} }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: async () => {} }));
let mockReady: Promise<void>;
let mockInstallId: string;
jest.mock('@/store/install-id', () => ({
  getInstallId: () => mockInstallId,
  get installIdReady() {
    return mockReady;
  },
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/services/media-download', () => ({ downloadToCache: jest.fn(async () => 'file:///cache/generated.png') }));

type Output = { serverId: string; workflowId: string; destination?: string; promptId: string; sourceId: string };
function asset({ serverId, workflowId, destination, promptId, sourceId }: Output): MediaAsset {
  return {
    id: [serverId, workflowId, destination, promptId, sourceId].join(':'),
    serverId,
    workflowId,
    path: 'file:///gallery/generated.png',
    kind: 'image',
    metadata: { promptId, destination, sourceId, originalUrl: sourceId, timestamp: '2026-10-01T00:00:00Z' },
  };
}
const mockRead = async (serverId: string, workflowId: string) =>
  useMediaStore.getState().assets.filter((item) => item.serverId === serverId && item.workflowId === workflowId);
const write = async (output: Output) => {
  const saved = asset(output);
  useMediaStore.getState().upsert(saved);
  return { path: saved.path };
};
const mockSave = jest.fn(write);
const mockCommit = jest.fn(async () => {});
jest.mock('@/services/image-storage', () => ({
  getGeneratedMedia: (...args: Parameters<typeof mockRead>) => mockRead(...args),
  beginMediaSaveBatch: () => ({ save: mockSave, commit: mockCommit }),
}));

const posted: string[] = [];
const queries: string[] = [];
const completed = new Set<string>();
let workflowId: string;
let lostReply = false;
let assigned: string | undefined;
const beforeRead = jest.fn<Promise<Response | void>, [string]>();
const history = (id: string, filenames = ['generated.png']) => ({
  [id]: {
    status: { completed: true, status_str: 'success' },
    outputs: { '8': { images: filenames.map((filename) => ({ filename, type: 'output' })) } },
  },
});
let files: string[];
const run = (options = '') => shell()('portal workflow run portrait ' + options);
const sensitive = /fake-private-token|studio\.invalid|private-response|raw-input|raw-trace|raw-extra/;
function nodeFailure(url: string) {
  return {
    node_id: '8',
    node_type: 'SaveImage',
    exception_type: 'ValueError',
    exception_message: 'broken node',
    type: 'invalid_input',
    message: 'broken node',
    current_inputs: { text: 'raw-input' },
    traceback: ['raw-trace', url],
    details: 'raw-extra ' + url,
    extra_info: { request_url: url, token: 'fake-private-token' },
  };
}

// Capture actual diagnostic arguments, including Error messages hidden by JSON.stringify.
function monitorPrivacy() {
  const logs = (['debug', 'info', 'log', 'warn', 'error'] as const).map((method) =>
    jest.spyOn(console, method).mockImplementation(() => {}),
  );
  return (result: unknown) => {
    const observed = [
      result,
      getPendingJobs(),
      jest.mocked(showToast.error).mock.calls,
      jest.mocked(diag).mock.calls,
      ...logs.map((log) => log.mock.calls),
    ];
    const sources = ['command', 'pending', 'alert', 'diagnostics', 'debug', 'info', 'log', 'warn', 'error'];
    const leaked = observed.flatMap((entry, i) => {
      const text = JSON.stringify(entry, (_, value) => (value instanceof Error ? String(value) : value));
      return sensitive.test(text) ? [sources[i]] : [];
    });
    expect(leaked).toEqual([]);
  };
}

const releases = new Set<() => void>();
function gate() {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  releases.add(release);
  return { ready, release };
}

beforeAll(startNodeSettings);

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.clearAllMocks();
  mockReady = Promise.resolve();
  mockInstallId = 'phone';
  beforeRead.mockReset().mockResolvedValue(undefined);
  mockSave.mockReset().mockImplementation(write);
  await Promise.all([
    usePendingJobsStore.persist.rehydrate(),
    useServersStore.persist.rehydrate(),
    useMediaStore.persist.rehydrate(),
  ]);
  useServersStore.setState({
    servers: [
      {
        id: 's',
        name: 'Studio',
        host: 'studio.invalid',
        port: 8188,
        useSSL: 'Never',
        status: 'online',
        tokenSlot: 'current',
        token: 'fake-private-token',
      },
    ],
  });
  useWorkflowStore.setState({ assets: [], bindings: [], workflow: [] });
  workflowId = useWorkflowStore.getState().addWorkflow({
    name: 'Portrait',
    serverId: 's',
    addMethod: 'preset',
    data: { '8': { id: '8', class_type: 'SaveImage', inputs: {}, _meta: { title: 'Final' } } },
  });

  posted.length = queries.length = 0;
  completed.clear();
  assigned = undefined;
  lostReply = false;
  files = ['generated.png'];
  usePendingJobsStore.setState({ jobs: [] });
  useMediaStore.setState({ assets: [] });
  (expoFetch as jest.Mock).mockImplementation(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === '/prompt' && init.method === 'POST') {
      const id = JSON.parse(String(init.body)).prompt_id;
      posted.push(id);
      if (lostReply) throw new Error(`connection lost after sending to ${url}`);
      return Response.json({ prompt_id: assigned ?? id });
    }
    queries.push(path);
    if (path === '/queue')
      return Response.json({ queue_running: posted.map((id) => [0, assigned ?? id]), queue_pending: [] });
    if (path.startsWith('/history/')) {
      const id = path.slice('/history/'.length);
      const override = await beforeRead(url);
      return override ?? Response.json(completed.has(id) ? history(id, files) : {});
    }
    throw new Error('unexpected request');
  });
});

afterEach(async () => {
  for (const release of releases) release();
  releases.clear();
  jest.restoreAllMocks();
  usePendingJobsStore.setState({ jobs: [] });
  await recovery.reconcileAll();
  jest.useRealTimers();
});

function expectReads(id: string, historyCount: number, queueCount: number) {
  expect(queries.filter((path) => path === '/history/' + id)).toHaveLength(historyCount);
  expect(queries.filter((path) => path === '/queue')).toHaveLength(queueCount);
  expect(queries).toHaveLength(historyCount + queueCount);
}

function savedOnce(id: string) {
  expect(posted).toEqual([expect.any(String)]);
  expect(downloadToCache).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledWith(
    expect.objectContaining({
      serverId: 's',
      workflowId,
      destination: 'current',
      promptId: id,
      outputNode: { id: '8', title: 'Final' },
    }),
  );
  expect(mockCommit).toHaveBeenCalledTimes(1);
  expect(getPendingJobs()).toEqual([]);
}

test.each(['lost acknowledgement', 'queued', 'timed out', 'history failed'])(
  '%s: recover the accepted ID on the automatic timer without opening another screen',
  async (mode) => {
    const reconcile = jest.spyOn(recovery, 'reconcileAll');
    const assertPrivate = monitorPrivacy();
    lostReply = mode === 'lost acknowledgement';
    if (!lostReply) assigned = 'server-assigned-id';
    if (mode === 'history failed')
      beforeRead.mockImplementationOnce(async (url) => {
        throw new Error('private-response ' + url);
      });
    const result = await run(
      mode === 'queued' ? '' : mode === 'timed out' ? '--wait --timeout 0' : '--wait --timeout 10',
    );
    const id = assigned ?? posted[0];
    expect(posted).toEqual([expect.any(String)]);
    expect(getPendingJobs()).toEqual([
      expect.objectContaining({ serverId: 's', destination: 'current', promptId: id, workflowId }),
    ]);
    expect(sensitive.test(JSON.stringify([result, getPendingJobs()]))).toBe(false);
    if (mode === 'lost acknowledgement' || mode === 'history failed') {
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toMatch(/check the queue/i);
    } else {
      expect(result.exitCode).toBe(0);
      expect(result.json).toMatchObject({ promptId: id, status: mode === 'queued' ? 'queued' : 'running' });
      if (mode === 'timed out') expect(result.json.waited).toBe('timed out');
    }
    expect(reconcile).toHaveBeenCalledTimes(1);
    await reconcile.mock.results[0].value;
    expect(queries.slice(-2)).toEqual([`/history/${id}`, '/queue']);
    expect(getPendingJobs()).toHaveLength(1);
    expect(mockSave).not.toHaveBeenCalled();

    completed.add(id);
    await jest.advanceTimersByTimeAsync(5000);
    savedOnce(id);
    await Promise.all([recovery.reconcileAll(), recovery.reconcileAll()]);
    savedOnce(id);
    // Initial recovery, next automatic pass and the save read the same ID.
    expectReads(id, mode === 'history failed' ? 4 : 3, 1);
    expect(showToast.error).not.toHaveBeenCalled();
    assertPrivate(result);
  },
);

test.each(['poll interval', 'late success', 'late failure'])(
  'the deadline also limits the %s and a late response cannot resave',
  async (step) => {
    const assertPrivate = monitorPrivacy();
    const entered = gate();
    const late = gate();
    beforeRead.mockImplementationOnce(async (url) => {
      entered.release();
      await late.ready;
      if (step === 'late failure') throw new Error('private-response ' + url);
    });
    let returned = false;
    const waiting = run('--wait --timeout 1').finally(() => {
      returned = true;
    });
    await entered.ready;
    try {
      await jest.advanceTimersByTimeAsync(600);
      if (step === 'poll interval') late.release();
      await jest.advanceTimersByTimeAsync(399);
      expect(returned).toBe(false);
      await jest.advanceTimersByTimeAsync(1);
      expect(returned).toBe(true);
      expect((await waiting).json).toMatchObject({ status: 'running', waited: 'timed out', promptId: posted[0] });
      expect(getPendingJobs()).toHaveLength(1);
      completed.add(posted[0]);
      await jest.advanceTimersByTimeAsync(5000);
      savedOnce(posted[0]);
    } finally {
      late.release();
      await jest.advanceTimersByTimeAsync(2000);
      await waiting;
    }
    savedOnce(posted[0]);
    // The command itself had already issued one read before it timed out.
    expectReads(posted[0], 4, 1);
    expect(showToast.error).not.toHaveBeenCalled();
    assertPrivate(await waiting);
  },
);

test('an interrupted history query hands the job back to recovery, without echoing the reason', async () => {
  const entered = gate(),
    late = gate();
  const controller = new AbortController();
  const assertPrivate = monitorPrivacy();
  beforeRead.mockImplementationOnce(async (url) => {
    entered.release();
    await late.ready;
    throw new Error('private-response ' + url);
  });
  const waiting = route(workflowCommands, ['workflow', 'run', 'portrait', '--wait'], {
    stdin: '',
    signal: controller.signal,
  });
  await entered.ready;
  controller.abort('private-response');
  completed.add(posted[0]);
  await jest.advanceTimersByTimeAsync(0);
  late.release();
  const result = await waiting;
  expect(result.exitCode).not.toBe(0);
  expect(sensitive.test(JSON.stringify(result))).toBe(false);
  await jest.advanceTimersByTimeAsync(0);
  savedOnce(posted[0]);
  expect(showToast.error).not.toHaveBeenCalled();
  assertPrivate(result);
});

test('explicit rejection keeps node errors but does not return raw input, extra fields or traceback', async () => {
  const assertPrivate = monitorPrivacy();
  const reconcile = jest.spyOn(recovery, 'reconcileAll');
  (expoFetch as jest.Mock).mockImplementationOnce(async (url: string) =>
    Response.json(
      {
        error: { message: 'Validation failed', details: 'raw-extra ' + url },
        node_errors: { '8': { class_type: 'SaveImage', errors: [nodeFailure(url)], traceback: ['raw-trace'] } },
      },
      { status: 400 },
    ),
  );
  const result = await run();
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain('Validation failed');
  expect(JSON.parse(result.stderr.split('\n')[1])).toEqual({
    node_errors: { '8': { class_type: 'SaveImage', errors: [{ type: 'invalid_input', message: 'broken node' }] } },
  });
  expect(getPendingJobs()).toEqual([]);
  expect(reconcile).not.toHaveBeenCalled();
  expect(queries).toEqual([]);
  expect(expoFetch).toHaveBeenCalledTimes(1);
  const [url, init] = (expoFetch as jest.Mock).mock.calls[0];
  expect(new URL(url).pathname).toBe('/prompt');
  expect(init.method).toBe('POST');
  expect(downloadToCache).not.toHaveBeenCalled();
  expect(mockSave).not.toHaveBeenCalled();
  expect(mockCommit).not.toHaveBeenCalled();
  assertPrivate(result);
});

test('an execution error preserves safe diagnostics and recovery saves outputs that finished earlier', async () => {
  const assertPrivate = monitorPrivacy();
  const reconcile = jest.spyOn(recovery, 'reconcileAll');
  const id = 'server-assigned-id';
  assigned = id;
  beforeRead.mockImplementation(async (url) =>
    Response.json({
      [id]: {
        ...history(id)[id],
        status: {
          status_str: 'error',
          completed: false,
          messages: [['execution_error', nodeFailure(url)]],
        },
      },
    }),
  );
  const result = await run('--wait');
  expect(result.json.status).toBe('error');
  expect(result.json.error).toEqual({
    node_id: '8',
    node_type: 'SaveImage',
    exception_type: 'ValueError',
    exception_message: 'broken node',
  });
  await reconcile.mock.results[0].value;
  savedOnce(id);
  expect(showToast.error).toHaveBeenCalledTimes(1);
  assertPrivate(result);
});

test('redact a request URL and token embedded in the actual exception message', async () => {
  const assertPrivate = monitorPrivacy();
  const reconcile = jest.spyOn(recovery, 'reconcileAll');
  const id = 'server-assigned-id';
  assigned = id;
  completed.add(id);
  beforeRead.mockImplementationOnce(async (url) =>
    Response.json({
      [id]: {
        status: {
          status_str: 'error',
          completed: false,
          messages: [
            [
              'execution_error',
              { ...nodeFailure(url), exception_message: 'unavailable ' + url + ' fake-private-token' },
            ],
          ],
        },
      },
    }),
  );
  const result = await run('--wait');
  expect(result.json.error.exception_message).toMatch(/^unavailable /);
  await reconcile.mock.results[0].value;
  assertPrivate(result);
  savedOnce(id);
});

test('a failure to persist before sending rolls back the local ID and does not contact the server', async () => {
  const assertPrivate = monitorPrivacy();
  const reconcile = jest.spyOn(recovery, 'reconcileAll');
  jest.spyOn(pendingJobStorage, 'flush').mockRejectedValueOnce(new Error('private-response'));
  const result = await run('--wait');
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toMatch(/nothing was queued/i);
  expect(getPendingJobs()).toEqual([]);
  expect(posted).toEqual([]);
  expect(reconcile).not.toHaveBeenCalled();
  assertPrivate(result);
});

test('no new job is submitted when the wait duration is invalid or the command was already interrupted', async () => {
  const controller = new AbortController();
  controller.abort();
  expect(
    (await route(workflowCommands, ['workflow', 'run', 'portrait'], { stdin: '', signal: controller.signal })).exitCode,
  ).not.toBe(0);
  expect((await run('--wait --timeout bad')).exitCode).toBe(2);
  expect(posted).toEqual([]);
  expect(getPendingJobs()).toEqual([]);
  expect(queries).toEqual([]);
});

test('the next automatic pass checks an accepted job that arrived while another recovery owned the first pass', async () => {
  const entered = gate(),
    late = gate();
  beforeRead.mockImplementationOnce(async () => {
    entered.release();
    await late.ready;
  });
  const reconcile = jest.spyOn(recovery, 'reconcileAll');
  await run();
  expect(reconcile).toHaveBeenCalledTimes(1);
  await entered.ready;
  try {
    await run();
    expect(posted).toHaveLength(2);
    expect(reconcile.mock.results[0].value).toBe(reconcile.mock.results[1].value);
    posted.forEach((id) => completed.add(id));
  } finally {
    late.release();
    await reconcile.mock.results[0].value;
  }
  expect(getPendingJobs().map((job) => job.promptId)).toEqual([posted[1]]);
  await jest.advanceTimersByTimeAsync(5000);
  expect(getPendingJobs()).toEqual([]);
  expect(mockSave.mock.calls.map(([item]) => item.promptId)).toEqual(posted);
  expect(mockCommit).toHaveBeenCalledTimes(2);
  expect(downloadToCache).toHaveBeenCalledTimes(2);
});

function unrelated(id: string) {
  const reference = { serverId: 's', workflowId, destination: 'current', promptId: id, sourceId: 'sibling' };
  useMediaStore.setState({
    assets: [
      asset({ ...reference, serverId: 'other' }),
      asset({ ...reference, workflowId: 'other' }),
      asset({ ...reference, destination: 'earlier' }),
      asset({ ...reference, promptId: 'other' }),
    ],
  });
}

test.each(['in flight', 'finished'])(
  'a waiter reports the count when overlapping recovery is %s and saves only once',
  async (mode) => {
    const entered = gate(),
      late = gate(),
      saving = gate(),
      finishSave = gate();
    beforeRead.mockImplementationOnce(async () => {
      entered.release();
      await late.ready;
    });

    mockSave.mockImplementationOnce(async (output) => {
      saving.release();
      await finishSave.ready;
      return write(output);
    });
    const waiting = run('--wait --timeout 10');
    await entered.ready;
    const id = posted[0];
    unrelated(id);
    completed.add(id);
    const recoveryPass = recovery.reconcileAll();
    await saving.ready;
    if (mode === 'finished') {
      finishSave.release();
      await recoveryPass;
    }
    late.release();
    await jest.advanceTimersByTimeAsync(0);
    finishSave.release();
    const [result] = await Promise.all([waiting, recoveryPass]);
    expect(result.json).toMatchObject({ status: 'success', savedToGallery: 1, promptId: id });
    expect(sensitive.test(JSON.stringify(result))).toBe(false);
    savedOnce(id);
    expectReads(id, 3, 0);
  },
);

test('count previously saved and newly downloaded outputs only for this exact generation', async () => {
  assigned = 'server-assigned-id';
  unrelated(assigned);
  files = ['saved.png', 'generated.png'];
  useMediaStore.getState().upsert(
    asset({
      serverId: 's',
      workflowId,
      destination: 'current',
      promptId: assigned,
      sourceId: JSON.stringify(['saved.png', '', 'output']),
    }),
  );
  completed.add(assigned);
  const result = await run('--wait --timeout 5');
  expect(result.json).toMatchObject({ status: 'success', savedToGallery: 2, promptId: assigned });
  savedOnce(assigned);
});

test('stopping an Agent run while the install identity is loading cannot send or orphan a job', async () => {
  const identity = gate();
  mockReady = identity.ready;
  const controller = new AbortController();
  const running = route(workflowCommands, ['workflow', 'run', 'portrait'], { stdin: '', signal: controller.signal });
  await jest.advanceTimersByTimeAsync(0);
  expect(getPendingJobs()).toHaveLength(1);
  expect(posted).toEqual([]);
  controller.abort();
  identity.release();
  expect((await running).exitCode).not.toBe(0);
  expect(posted).toEqual([]);
  expect(getPendingJobs()).toEqual([]);
  expect(queries).toEqual([]);
});

// Echo the client_id submitted by the actual Agent, with another device running alongside it.
function queueServer() {
  const endpoint = (expoFetch as jest.Mock).getMockImplementation()!;
  const server = useServersStore.getState().servers[0];
  const response = { rejectDelete: false, queued: false, started: false, offline: false };
  const deleted: string[][] = [];
  let origin = '';
  let accepted = false;
  (expoFetch as jest.Mock).mockImplementation(async (url: string, init?: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === '/prompt' && init?.method === 'POST') origin = JSON.parse(String(init.body)).client_id;
    if (path !== '/queue') return endpoint(url, init);
    if (init?.method === 'POST') {
      deleted.push(JSON.parse(String(init.body)).delete);
      if (response.rejectDelete) return Response.json({}, { status: 503 });
      accepted = true;
      return Response.json({});
    }
    if (response.offline) return Response.json({}, { status: 503 });
    const own = [0, assigned ?? posted[0], {}, { client_id: origin }];
    return Response.json({
      queue_running: [[0, 'other', {}, { client_id: 'comfy-portal-tablet-1' }], ...(response.started ? [own] : [])],
      queue_pending: !response.started && (!accepted || response.queued) ? [own] : [],
    });
  });
  const selection = async () => ownJobs(parseQueueItems(await recovery.getClient(server).getQueue(), 'phone'));
  return { server, response, deleted, selection, visible: () => visiblePendingJobs(getPendingJobs(), server).length };
}

test.each(['queued', 'timeout/late', 'reply lost/late', 'failed removal then retry'])(
  'Agent to queue to background: %s',
  async (mode) => {
    const check = monitorPrivacy();
    const { response, server, selection, visible, deleted } = queueServer();
    lostReply = mode.startsWith('reply lost');
    if (!lostReply) assigned = 'server-id';
    const result = await run(mode === 'timeout/late' ? '--wait --timeout 0' : '');
    await recovery.reconcileAll();
    expect(visible()).toBe(1);
    expect(result.exitCode).toBe(lostReply ? 1 : 0);
    const id = assigned ?? posted[0];
    expect(getPendingJobs()[0]).toMatchObject({
      serverId: server.id,
      destination: 'current',
      workflowId,
      promptId: id,
    });
    const own = await selection();
    expect(own).toMatchObject({ count: 1, others: 1, running: false, pendingIds: [id] });
    if (mode.startsWith('failed')) {
      response.rejectDelete = true;
      await expect(recovery.deleteQueuedJobs(server, own.pendingIds)).rejects.toThrow(/503/);
      expect(visible()).toBe(1);
      response.rejectDelete = false;
    }
    await recovery.deleteQueuedJobs(server, (await selection()).pendingIds);
    await recovery.reconcileAll();
    expect(visible()).toBe(0);
    expect(await selection()).toMatchObject({ count: 0, others: 1, pendingIds: [] });
    // A confirmed removal vanishes from the UI while a late output can still arrive.
    expect(getPendingJobs()[0].queueRemoval).toMatchObject({ absentAt: expect.any(Number) });
    expect(deleted).toEqual(mode.startsWith('failed') ? [[id], [id]] : [[id]]);
    if (mode.endsWith('late')) {
      completed.add(id);
      await Promise.all([recovery.reconcileAll(), recovery.reconcileAll()]);
      savedOnce(id);
    }
    await jest.advanceTimersByTimeAsync(125_000);
    expect(posted).toHaveLength(1);
    expect(getPendingJobs()).toEqual([]);
    if (mode.endsWith('late')) savedOnce(id);
    else {
      expect(mockSave).not.toHaveBeenCalled();
      expect(downloadToCache).not.toHaveBeenCalled();
    }
    expect(showToast.error).not.toHaveBeenCalled();
    check(result);
  },
);

// Keep actual Zustand listeners. Record disposal also for a read that never answers.
function trackWaiters() {
  const jobs = usePendingJobsStore.subscribe;
  const servers = useServersStore.subscribe;
  const stopJobs = jest.spyOn(usePendingJobsStore, 'subscribe').mockImplementation((fn) => jest.fn(jobs(fn)));
  const stopServers = jest.spyOn(useServersStore, 'subscribe').mockImplementation((fn) => jest.fn(servers(fn)));
  return () => {
    expect(stopJobs).toHaveBeenCalled();
    expect(stopServers).toHaveBeenCalled();
    for (const sub of [...stopJobs.mock.results, ...stopServers.mock.results])
      expect(sub.value).toHaveBeenCalledTimes(1);
  };
}

test.each(['pending history', 'poll interval'])(
  'a confirmed removal releases the Agent during %s and a late result is recovered once',
  async (stage) => {
    const check = monitorPrivacy();
    const { server, selection, visible } = queueServer();
    const stopped = trackWaiters();
    const entered = gate(),
      late = gate();
    assigned = 'assigned-for-removal';
    beforeRead.mockImplementationOnce(async () => {
      entered.release();
      if (stage === 'pending history') await late.ready;
    });
    let done = false;
    const waiting = run('--wait --timeout 600').finally(() => {
      done = true;
    });
    await entered.ready;
    await jest.advanceTimersByTimeAsync(0);
    await recovery.deleteQueuedJobs(server, (await selection()).pendingIds);
    await recovery.reconcileAll();
    await jest.advanceTimersByTimeAsync(0);
    expect(visible()).toBe(0);
    expect(done).toBe(true);
    const result = await waiting;
    expect(result.json).toMatchObject({ status: 'removed', promptId: assigned, server: 'Studio' });
    expect(result.json.waited).toBeUndefined();
    stopped();
    expect(mockSave).not.toHaveBeenCalled();
    completed.add(assigned);
    await jest.advanceTimersByTimeAsync(5_000);
    savedOnce(assigned);
    expect(jest.getTimerCount()).toBe(0);
    late.release();
    await jest.advanceTimersByTimeAsync(600_000);
    savedOnce(assigned);
    check(result);
  },
);

test.each(['queued', 'queue unavailable', 'already running'])(
  'a delete acknowledgement cannot end the wait when %s',
  async (state) => {
    const { server, response, visible } = queueServer();
    const entered = gate();
    beforeRead.mockImplementationOnce(async () => {
      entered.release();
    });
    let done = false;
    const waiting = run('--wait --timeout 20').finally(() => {
      done = true;
    });
    await entered.ready;
    const id = posted[0];
    response.queued = state === 'queued';
    response.offline = state === 'queue unavailable';
    response.started = state === 'already running';
    await recovery.deleteQueuedJobs(server, [id]);
    await recovery.reconcileAll();
    await jest.advanceTimersByTimeAsync(500);
    expect(done).toBe(false);
    expect(visible()).toBe(1);
    expect(getPendingJobs()[0].queueRemoval).toBe(response.started ? undefined : 'requested');
    response.offline = false;
    completed.add(id);
    await jest.advanceTimersByTimeAsync(2_000);
    expect((await waiting).json).toMatchObject({ status: 'success', promptId: id, savedToGallery: 1 });
    await jest.advanceTimersByTimeAsync(20_000);
    savedOnce(id);
  },
);

test.each(['completion', 'timeout', 'address change', 'abort'])(
  'the Agent releases both subscriptions and the wait timer after %s',
  async (end) => {
    const stopped = trackWaiters();
    const entered = gate(),
      late = gate();
    const controller = new AbortController();
    beforeRead.mockImplementationOnce(async () => {
      entered.release();
      await late.ready;
    });
    let done = false;
    const waiting = route(workflowCommands, ['workflow', 'run', 'portrait', '--wait', '--timeout', '60'], {
      stdin: '',
      signal: controller.signal,
    }).finally(() => {
      done = true;
    });
    await entered.ready;
    const server = useServersStore.getState().servers[0];
    const job = getPendingJobs()[0];
    // A different destination using the same prompt ID cannot cancel this wait.
    usePendingJobsStore.getState().addJob({ ...job, destination: 'old', queueRemoval: { absentAt: Date.now() } });
    useServersStore.setState({ servers: [{ ...server, name: 'New name' }] });
    await jest.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    usePendingJobsStore.getState().removeJob(job.serverId, job.promptId, 'old');
    if (end === 'completion') {
      completed.add(job.promptId);
      late.release();
    } else if (end === 'timeout') await jest.advanceTimersByTimeAsync(60_000);
    else if (end === 'address change')
      useServersStore.setState({ servers: [{ ...server, host: 'changed.invalid', tokenSlot: 'changed' }] });
    else controller.abort();
    await jest.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    const result = await waiting;
    expect(result.exitCode).toBe(end === 'address change' ? 4 : end === 'abort' ? 5 : 0);
    if (end === 'completion') expect(JSON.parse(result.stdout).status).toBe('success');
    if (end === 'timeout') expect(JSON.parse(result.stdout).waited).toBe('timed out');
    stopped();
    // Disarm the independent background retry. No command timers may remain.
    usePendingJobsStore.setState({ jobs: [] });
    await recovery.reconcileAll();
    await jest.advanceTimersByTimeAsync(0);
    expect(jest.getTimerCount()).toBe(0);
    late.release();
    await jest.advanceTimersByTimeAsync(60_000);
    expect(posted).toHaveLength(1);
    expect(mockSave).toHaveBeenCalledTimes(end === 'completion' ? 1 : 0);
  },
);

test('cold-start Agent waits for ownership, posts once, then stops waiting only for the selected job', async () => {
  const identity = gate();
  mockInstallId = 'temporary';
  mockReady = identity.ready;
  const { server, selection, visible, deleted } = queueServer();
  const peek = gate();
  assigned = 'accepted-after-restore';
  beforeRead.mockImplementationOnce(async () => peek.release());
  const waiting = run('--wait --timeout 600');
  await jest.advanceTimersByTimeAsync(0);
  expect(getPendingJobs()).toHaveLength(1);
  expect(posted).toHaveLength(0);
  expect(queries).toHaveLength(0);
  mockInstallId = 'phone';
  identity.release();
  await peek.ready;
  const own = await selection();
  expect(own).toMatchObject({ count: 1, others: 1, pendingIds: [assigned] });
  await recovery.deleteQueuedJobs(server, own.pendingIds);
  await recovery.reconcileAll();
  await jest.advanceTimersByTimeAsync(0);
  expect((await waiting).json).toMatchObject({ status: 'removed', promptId: assigned });
  expect(visible()).toBe(0);
  expect(deleted).toEqual([[assigned]]);
  expect(await selection()).toMatchObject({ count: 0, others: 1 });
  await jest.advanceTimersByTimeAsync(125_000);
  expect(posted).toHaveLength(1);
  expect(getPendingJobs()).toEqual([]);
  expect(showToast.error).not.toHaveBeenCalled();
  expect(mockSave).not.toHaveBeenCalled();
});
