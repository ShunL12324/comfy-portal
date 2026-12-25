import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import {
  GenerationProvider,
  useGenerationActions,
  useGenerationStatus,
} from '@/features/generation/context/generation-context';
import { getClient, reconcileAll } from '@/features/generation/services/job-recovery';
import { showLostRunsOnScreen, useLostRunsStore } from '@/features/generation/stores/lost-runs-store';
import * as runFailures from '@/features/generation/stores/run-failure-store';
import {
  getPendingJobs,
  pendingJobStorage,
  usePendingJobsStore,
} from '@/features/generation/stores/pending-jobs-store';
import { ownJobs, parseQueueItems, visiblePendingJobs } from '@/features/generation/utils/queue-items';
import type { Server } from '@/features/server/types';
import { diagnosticsText } from '@/utils/diagnostics';
import { downloadToCache } from '@/services/media-download';
import { fetchWithAuth } from '@/services/network';
import { showToast } from '@/utils/toast';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/store/install-id', () => ({ getInstallId: () => 'phone' }));
jest.mock('@/services/network', () => ({
  buildServerUrl: async (_ssl: unknown, host: string, _port: string, path: string) => host + path,
  fetchWithAuth: jest.fn(),
}));
jest.mock('@/services/server-scheme', () => ({ resolveScheme: async () => 'http' }));
jest.mock('@/services/secrets/startup', () => ({ secretsReady: async () => {} }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: async () => {} }));
jest.mock('@/services/media-download', () => ({ downloadToCache: jest.fn(async (url: string) => url) }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'job-' + ++mockSequence }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: {
    getState: () => ({ servers: [mockServer] }),
    persist: { hasHydrated: () => true },
  },
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: { getState: () => ({ workflow: [], updateUsage: jest.fn() }) },
}));
jest.mock('@/features/workflow/services/run-prompt', () => ({
  applyRandomSeeds: () => {},
  prepareRunPrompt: async (_server: string, _workflow: string, prompt: unknown) => ({ prompt, refusal: null }),
}));
jest.mock('@/services/image-storage', () => ({
  getGeneratedMedia: async () => mockSaved,
  beginMediaSaveBatch: () => ({ save: mockSave, commit: async () => {} }),
}));

const original: Server = { id: 's', host: 'a.invalid', port: 8188, useSSL: 'Never', name: 'A', status: 'online' };
let mockServer: Server;
let mockSequence: number;
const mockSaved: { metadata: { promptId: string; sourceId: string; destination?: string } }[] = [];
const mockSave = jest.fn(async ({ promptId, sourceId, destination }) => {
  mockSaved.push({ metadata: { promptId, sourceId, destination } });
  return { path: promptId + '.png' };
});
const workflow = { '7': { id: '7', class_type: 'SaveImage', inputs: {}, _meta: undefined } };
const output = {
  status: { status_str: 'success' },
  outputs: { '7': { images: [{ filename: 'a.png', type: 'output' }] } },
};
const json = (value: unknown, status = 200) => ({ ok: status === 200, status, json: async () => value });
const row = (id: string) => [0, id, {}, { client_id: 'comfy-portal-' + (id === 'foreign' ? 'other' : 'phone') + '-1' }];
const waiting = new Set<string>();
const running = new Set<string>();
const history = new Map<string, unknown>();
const requests: string[][] = [];
let onDelete: () => Promise<number>;
let onHistory: (id: string) => Promise<void>;
let tree: ReactTestRenderer;
function Probe() {
  return (
    <State
      status={useGenerationStatus()}
      actions={useGenerationActions()}
      failure={runFailures.useRunFailure('s', 'wf')}
    />
  );
}
function State(_props: {
  failure: ReturnType<typeof runFailures.useRunFailure>;
  status: ReturnType<typeof useGenerationStatus>;
  actions: ReturnType<typeof useGenerationActions>;
}) {
  return null;
}
const ui = () => tree.root.findByType(State).props as Parameters<typeof State>[0];
const start = async () => {
  await act(async () => {
    void ui().actions.generate(workflow, 'wf', 's');
  });
  return ui().status.waitingPromptId!;
};
const cancel = async (ids: string[]) => {
  await act(async () => {
    await ui().actions.deleteQueueItems(ids);
    await reconcileAll();
  });
};
const advance = async (ms: number) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
    await reconcileAll();
  });
};
const store = usePendingJobsStore.getState;
const submissionCount = () =>
  jest.mocked(fetchWithAuth).mock.calls.filter(([url]) => String(url).endsWith('/prompt')).length;

beforeEach(async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
  mockServer = original;
  runFailures.dismissRunFailure('s', 'wf');
  mockSequence = 0;
  waiting.clear();
  running.clear();
  history.clear();
  mockSaved.length = 0;
  requests.length = 0;
  onDelete = async () => 200;
  onHistory = async () => {};
  await usePendingJobsStore.persist.rehydrate();
  usePendingJobsStore.setState({ jobs: [] });
  useLostRunsStore.setState({ lost: {} });
  (fetchWithAuth as jest.Mock).mockImplementation(async (url: string, _token: unknown, options?: RequestInit) => {
    const path = url.slice(url.indexOf('/'));
    if (path === '/prompt') {
      const { prompt_id } = JSON.parse(String(options?.body));
      waiting.add(prompt_id);
      return json({ prompt_id });
    }
    if (path === '/queue' && options?.method === 'POST') {
      const ids: string[] = JSON.parse(String(options.body)).delete;
      requests.push(ids);
      const status = await onDelete();
      if (status === 200) ids.forEach((id) => waiting.delete(id));
      return json({}, status);
    }
    if (path === '/queue') return json({ queue_pending: [...waiting].map(row), queue_running: [...running].map(row) });
    if (path.startsWith('/history/')) {
      const id = path.slice('/history/'.length);
      await onHistory(id);
      return json(history.has(id) ? { [id]: history.get(id) } : {});
    }
    throw new Error('unexpected request ' + path);
  });
  jest.spyOn(getClient(mockServer), 'ensureLive').mockResolvedValue(true);
  jest.spyOn(getClient(mockServer), 'connect').mockResolvedValue(undefined);
  jest.spyOn(getClient(mockServer), 'isConnected').mockReturnValue(true);
  await act(async () => {
    tree = create(
      <GenerationProvider serverId="s">
        <Probe />
      </GenerationProvider>,
    );
    await reconcileAll();
  });
});
afterEach(async () => {
  await act(async () => {
    tree.unmount();
    getClient(mockServer).disconnect();
    usePendingJobsStore.setState({ jobs: [] });
    await reconcileAll();
    await pendingJobStorage.flush();
  });
  jest.restoreAllMocks();
  jest.clearAllTimers();
  jest.useRealTimers();
});

test.each([1, 3])(
  'removing %i own waiting jobs releases Run and cannot become a loss after rehydration',
  async (count) => {
    waiting.add('foreign');
    for (let i = 0; i < count; i++) await start();
    let pendingIds!: string[];
    await act(async () => {
      pendingIds = ownJobs(parseQueueItems(await ui().actions.getQueue(), 'phone')).pendingIds;
    });
    expect(pendingIds).toHaveLength(count);
    await cancel(pendingIds);
    expect(requests).toEqual([pendingIds]);
    expect([...waiting]).toEqual(['foreign']);
    expect(ui().status).toMatchObject({ status: 'idle', outstanding: 0 });
    expect(ui().status.waitingPromptId).toBeUndefined();
    expect(visiblePendingJobs(getPendingJobs(), mockServer).length).toBe(0);
    expect(getClient(mockServer).isGenerating()).toBe(false);
    await pendingJobStorage.flush();
    await usePendingJobsStore.persist.rehydrate();
    await advance(125_000);
    expect(getPendingJobs()).toEqual([]);
    expect(useLostRunsStore.getState().lost).toEqual({});
    expect(showToast.error).not.toHaveBeenCalled();
    expect(mockSave).not.toHaveBeenCalled();
    expect(submissionCount()).toBe(count);
  },
);

test('an old waiting job removed by its user does not produce the inline or off-screen loss', async () => {
  const id = await start();
  jest.setSystemTime(Date.now() + 65_000);
  await cancel([id]);
  await advance(125_000);
  expect(useLostRunsStore.getState().lost).toEqual({});
  expect(showToast.error).not.toHaveBeenCalled();
});

test('failed deletion keeps the exact job live and a running sibling survives a successful retry', async () => {
  const first = await start();
  waiting.delete(first);
  running.add(first);
  const second = await start();
  const before = getPendingJobs();
  onDelete = async () => 503;
  await expect(ui().actions.deleteQueueItems([second])).rejects.toThrow('503');
  expect(getPendingJobs()).toEqual(before);
  expect(ui().status.outstanding).toBe(2);
  onDelete = async () => 200;
  await cancel([second]);
  expect(ui().status.outstanding).toBe(1);
  expect(ui().status.waitingPromptId).toBe(first);
  expect(getClient(mockServer).isGenerating()).toBe(true);
});

test('a job which starts before the delete reply keeps tracking, then saves exactly once', async () => {
  const id = await start();
  onDelete = async () => {
    running.add(id);
    return 200;
  };
  await cancel([id]);
  expect(ui().status).toMatchObject({
    status: 'generating',
    activePromptId: id,
    outstanding: 1,
    waitingPromptId: undefined,
  });
  expect(getClient(mockServer).isGenerating()).toBe(true);
  expect(getPendingJobs()[0].queueRemoval).toBeUndefined();
  expect(visiblePendingJobs(getPendingJobs(), mockServer).length).toBe(1);
  running.clear();
  history.set(id, output);
  await advance(20_000);
  await advance(125_000);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(ui().status.outstanding).toBe(0);
  expect(getPendingJobs()).toEqual([]);
  expect(submissionCount()).toBe(1);
  expect(showToast.error).not.toHaveBeenCalled();
});

test('an already completed job reaches Run while live and recovery paths compete for its output', async () => {
  const id = await start();
  onDelete = async () => {
    history.set(id, output);
    return 200;
  };
  await cancel([id]);
  await advance(125_000);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(ui().status).toMatchObject({ status: 'idle', generatedMedia: ['file://' + id + '.png'] });
  expect(getPendingJobs()).toEqual([]);
  expect(submissionCount()).toBe(1);
  expect(showToast.error).not.toHaveBeenCalled();
});

test('a late history entry after cancellation and rehydration is saved without resubmission', async () => {
  const id = await start();
  jest.setSystemTime(Date.now() + 120_000);
  await cancel([id]);
  expect(ui().status.status).toBe('idle');
  expect(visiblePendingJobs(getPendingJobs(), mockServer).length).toBe(0);
  await pendingJobStorage.flush();
  const prior = getPendingJobs()[0];
  await usePendingJobsStore.persist.rehydrate();
  expect(getPendingJobs()[0]).not.toBe(prior);
  expect(getPendingJobs()[0]).toEqual(prior);
  history.set(id, output);
  await advance(125_000);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(getPendingJobs()).toEqual([]);
  expect(submissionCount()).toBe(1);
  expect(useLostRunsStore.getState().lost).toEqual({});
});

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

test('a delayed acknowledgement cannot hide a replacement record or an identical ID on another destination', async () => {
  const id = await start();
  const sent = gate();
  const reply = gate();
  onDelete = async () => {
    sent.release();
    await reply.promise;
    return 200;
  };
  const deleting = ui().actions.deleteQueueItems([id]);
  await sent.promise;
  const old = getPendingJobs()[0];
  store().addJob({ ...old, workflowId: 'new-workflow' });
  store().addJob({ ...old, destination: 'new-address', workflowId: 'another' });
  store().addJob({ ...old, promptId: 'sibling', workflowId: 'sibling-workflow' });
  const replacement = getPendingJobs();
  await act(async () => {
    reply.release();
    await deleting;
    await reconcileAll();
  });
  expect(getPendingJobs()).toEqual(replacement);
  expect(visiblePendingJobs(getPendingJobs(), mockServer).length).toBe(2);
  expect(visiblePendingJobs(getPendingJobs(), { id: 's', tokenSlot: 'new-address' }).length).toBe(1);
  expect(showToast.error).not.toHaveBeenCalled();
});

test('a lost verdict already in flight waits for the targeted deletion and rechecks the new record', async () => {
  const id = await start();
  jest.setSystemTime(Date.now() + 65_000);
  waiting.delete(id);
  let lookups = 0;
  const lastCheck = gate();
  const allowHistory = gate();
  const deleting = gate();
  const allowReply = gate();
  onHistory = async () => {
    if (++lookups === 2) {
      lastCheck.release();
      await allowHistory.promise;
    }
  };
  onDelete = async () => {
    deleting.release();
    await allowReply.promise;
    return 200;
  };
  await act(async () => {
    const previous = reconcileAll();
    await lastCheck.promise;
    const deletion = ui().actions.deleteQueueItems([id]);
    await deleting.promise;
    allowHistory.release();
    await previous;
    expect(getPendingJobs()).toHaveLength(1);
    expect(useLostRunsStore.getState().lost).toEqual({});
    allowReply.release();
    await deletion;
    await reconcileAll();
  });
  await advance(125_000);
  expect(ui().status.outstanding).toBe(0);
  expect(getPendingJobs()).toEqual([]);
  expect(showToast.error).not.toHaveBeenCalled();
  expect(submissionCount()).toBe(1);
});

test('an unreachable history check cannot erase a cancelled job or turn it into a loss', async () => {
  const id = await start();
  onHistory = async () => {
    throw new Error('offline');
  };
  await cancel([id]);
  await advance(125_000);
  expect(ui().status.status).toBe('idle');
  expect(getPendingJobs()).toHaveLength(1);
  expect(visiblePendingJobs(getPendingJobs(), mockServer).length).toBe(0);
  expect(useLostRunsStore.getState().lost).toEqual({});
  onHistory = async () => {};
  history.set(id, output);
  await advance(5_000);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(getPendingJobs()).toEqual([]);
});

const sensitive = 'https://private.invalid:8188/history/7?token=FAKE_KEY Bearer SECOND_KEY';
const serverFailure = (nodeId: string, exceptionType: string, exceptionMessage: string) => ({
  status: {
    status_str: 'error',
    messages: [
      [
        'execution_error',
        {
          node_id: nodeId,
          node_type: 'SaveImage',
          exception_type: exceptionType,
          exception_message: exceptionMessage,
          traceback: ['SENSITIVE_TRACE ' + sensitive],
          current_inputs: { text: ['SENSITIVE_INPUT'] },
          extra_info: 'SENSITIVE_EXTRA',
          details: 'SENSITIVE_DETAIL',
        },
      ],
    ],
  },
});
const secretPattern = /private\.invalid|FAKE_KEY|SECOND_KEY|SENSITIVE_|broken node/;

test.each(['visible', 'unmounted'])('failure racing a cancellation is reported once with Run %s', async (page) => {
  const id = await start();
  const offset = diagnosticsText().length;
  const report = jest.spyOn(runFailures, 'reportRunFailure');
  const leave = showLostRunsOnScreen('s', 'wf');
  const replied = gate();
  const allowReply = gate();
  onDelete = async () => {
    replied.release();
    await allowReply.promise;
    history.set(id, serverFailure('12:5', 'torch.cuda.OutOfMemoryError', sensitive));
    return 200;
  };
  try {
    const pending = ui().actions.deleteQueueItems([id]);
    await replied.promise;
    if (page === 'unmounted') {
      leave();
      act(() => tree.unmount());
    }
    await act(async () => {
      allowReply.release();
      await pending;
      await reconcileAll();
    });
    await advance(125_000);
    expect(report).toHaveBeenCalledTimes(1);
    if (page === 'visible') {
      expect(ui().status.status).toBe('idle');
      expect(ui().failure).toMatchObject({
        kind: 'failed',
        nodeId: '12:5',
        repair: 'size',
        retryable: false,
        message: 'Not enough memory.',
      });
      expect(showToast.error).not.toHaveBeenCalled();
    } else {
      expect(showToast.error).toHaveBeenCalledTimes(1);
      expect(showToast.error).toHaveBeenCalledWith('Generation failed', 'Not enough memory.');
    }
  } finally {
    if (page === 'visible') leave();
  }
  const lines = diagnosticsText().slice(offset);
  expect(lines).toMatch(/\[cp:track\].*resolved .*"nodeId":"12:5".*"category":"Out of memory"/);
  expect(lines).not.toMatch(secretPattern);
  expect(JSON.stringify(jest.mocked(console.log).mock.calls)).not.toMatch(secretPattern);
  expect(getPendingJobs()).toEqual([]);
  expect(useLostRunsStore.getState().lost).toEqual({});
  expect(submissionCount()).toBe(1);
});

test.each([
  ['8', 'ValueError', 'broken node', 'Node #8 · Invalid value (ValueError)'],
  ['8', 'ValueError', sensitive, 'Node #8 · Invalid value (ValueError)'],
  [sensitive, sensitive, sensitive, 'Server execution failed'],
])('background recovery shows safe node and failure information (case %#)', async (nodeId, kind, message, expected) => {
  const offset = diagnosticsText().length;
  store().addJob({ serverId: 's', workflowId: 'wf', queuedAt: Date.now(), promptId: 'failed' });
  history.set('failed', { ...serverFailure(nodeId, kind, message), outputs: output.outputs });
  await advance(0);
  await advance(125_000);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(showToast.error).toHaveBeenCalledTimes(1);
  expect(showToast.error).toHaveBeenCalledWith('Generation failed', expected);
  expect(diagnosticsText().slice(offset)).not.toMatch(secretPattern);
  expect(getPendingJobs()).toEqual([]);
  expect(submissionCount()).toBe(0);
});

test.each(['download', 'save'])(
  'recovery retries a failed %s without logging the raw error or the request',
  async (stage) => {
    const offset = diagnosticsText().length;
    const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const error = new Error(sensitive);
    if (stage === 'download') jest.mocked(downloadToCache).mockRejectedValueOnce(error);
    else mockSave.mockRejectedValueOnce(error);
    store().addJob({ serverId: 's', workflowId: 'wf', queuedAt: Date.now(), promptId: 'retry' });
    history.set('retry', output);
    await act(async () => {
      await reconcileAll();
    });
    expect(getPendingJobs()).toHaveLength(1);
    expect(warning).toHaveBeenCalledTimes(1);
    expect(warning.mock.calls.flat()).not.toContain(error);
    expect(warning.mock.calls.flat().map(String).join(' ')).not.toMatch(secretPattern);
    const lines = diagnosticsText().slice(offset);
    expect(lines).toContain('"nodeId":"7"');
    expect(lines).toContain('"category":"' + stage + '"');
    expect(lines).not.toMatch(secretPattern);
    await advance(125_000);
    expect(mockSaved).toHaveLength(1);
    expect(getPendingJobs()).toEqual([]);
    expect(showToast.error).not.toHaveBeenCalled();
    expect(submissionCount()).toBe(0);
  },
);
