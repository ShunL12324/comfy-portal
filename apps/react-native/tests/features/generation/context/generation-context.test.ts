/**
 * One Generate press queues one prompt.
 *
 * The button stays enabled while runs are in flight, because queueing several
 * is allowed. A second press that lands while the first is still being
 * submitted (onPre hooks, socket liveness check, POST /prompt) used to queue
 * the same run twice.
 */
import { startNodeSettings } from '@/features/workflow/stores/node-display-store';
import { useLibraryRead } from '@/features/workflow/stores/library-storage';
import { mountRunDraft, getRunDraft, updateRunDraft } from '@/features/workflow/stores/run-draft';
import { createElement, type ComponentProps } from 'react';
import { act, create } from 'react-test-renderer';
import {
  GenerationProvider,
  useGenerationActions,
  useGenerationNodeRun,
  useGenerationProgress,
  useGenerationQueue,
  useGenerationStatus,
} from '@/features/generation/context/generation-context';
import { finalizeJob, type JobOutputListener } from '@/features/generation/services/job-recovery';
import { useRunFailure } from '@/features/generation/stores/run-failure-store';
import { ExecutionError, PromptRejectedError } from '@/services/comfy-client';
import { lostRunKey, useLostRunsStore } from '@/features/generation/stores/lost-runs-store';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));
jest.mock('@/utils/diagnostics', () => ({ diag: jest.fn(), redactUrl: (url: string) => url }));
// Expo's Jest crypto stub returns undefined. Give each submitted job its own ID, as the app does.
let mockNextJob = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'local-' + ++mockNextJob }));
jest.mock('@/store/install-id', () => ({ getInstallId: () => 'install' }));
let mockHost = 'studio';
let mockSlot: string | undefined;
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: { getState: () => ({ servers: [{ id: 'server-1', host: mockHost, tokenSlot: mockSlot }] }) },
}));
const mockUsage = jest.fn();
const mockLibrary: { id: string; serverId: string; data: typeof WORKFLOW }[] = [];
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: { getState: () => ({ workflow: mockLibrary, updateUsage: mockUsage }) },
}));
const mockRegistry = { jobs: [] as unknown[], addJob: jest.fn(), removeJob: jest.fn(), replaceJobId: jest.fn() };
const mockFlush = jest.fn(async () => {});
jest.mock('@/features/generation/stores/pending-jobs-store', () => ({
  pendingJobStorage: { flush: () => mockFlush() },
  usePendingJobsStore: { getState: () => mockRegistry },
}));

const mockClient = {
  onQueueUpdate: undefined as unknown,
  ensureLive: jest.fn(async () => true),
  isConnected: () => true,
  submitPrompt: jest.fn(),
  interrupt: jest.fn(async (_promptId: string) => {}),
  connect: jest.fn(async () => {}),
  getQueue: jest.fn(async () => ({ queue_running: [] as unknown[], queue_pending: [] as unknown[] })),
};
// Listeners the provider registered, by prompt id.
const mockListeners = new Map<string, JobOutputListener>();
jest.mock('@/features/generation/services/job-recovery', () => ({
  getClient: () => mockClient,
  getExistingClient: () => mockClient,
  finalizeJob: jest.fn(async () => ['file:///result.png']),
  reconcileAll: jest.fn(async () => {}),
  watchJobOutputs: (_serverId: string, promptId: string, listener: JobOutputListener) => {
    mockListeners.set(promptId, listener);
    return () => mockListeners.delete(promptId);
  },
}));

// This suite mounts the provider without the root and mocks the workflow library.
beforeAll(async () => {
  useLibraryRead.setState({ workflows: 'ready' });
  await startNodeSettings();
});

const WORKFLOW = { '1': { class_type: 'A', inputs: {} } } as any;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('presses while a submit is in flight are ignored; later ones queue again', async () => {
  let actions!: ReturnType<typeof useGenerationActions>;
  const Probe = () => {
    actions = useGenerationActions();
    return null;
  };
  await act(async () => {
    create(createElement(GenerationProvider, null, createElement(Probe)));
  });

  const firstSubmit = deferred<{ promptId: string; completion: Promise<void> }>();
  const firstCompletion = deferred<void>();
  mockClient.submitPrompt.mockReturnValueOnce(firstSubmit.promise);

  let first!: Promise<void>;
  await act(async () => {
    first = actions.generate(WORKFLOW, 'workflow-1', 'server-1');
    void actions.generate(WORKFLOW, 'workflow-1', 'server-1');
    void actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(mockClient.submitPrompt).toHaveBeenCalledTimes(1);

  // Once the first prompt is with the server, queueing another is allowed.
  await act(async () => {
    firstSubmit.resolve({ promptId: 'p1', completion: firstCompletion.promise });
  });
  const secondCompletion = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'p2', completion: secondCompletion.promise });
  let second!: Promise<void>;
  await act(async () => {
    second = actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(mockClient.submitPrompt).toHaveBeenCalledTimes(2);

  await act(async () => {
    firstCompletion.resolve();
    secondCompletion.resolve();
    await Promise.all([first, second]);
  });
});

test('results appear one by one while saving, and a mid-batch failure keeps the ones shown', async () => {
  let actions!: ReturnType<typeof useGenerationActions>;
  let status!: ReturnType<typeof useGenerationStatus>;
  const Probe = () => {
    actions = useGenerationActions();
    status = useGenerationStatus();
    return null;
  };
  await act(async () => {
    create(createElement(GenerationProvider, null, createElement(Probe)));
  });

  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'p3', completion: Promise.resolve() });
  const gates = [deferred<void>(), deferred<void>(), deferred<void>()];
  jest.mocked(finalizeJob).mockImplementationOnce(async () => {
    const listener = mockListeners.get('p3')!;
    listener.onResultsFound?.(3);
    listener.onDownloadProgress?.(10);
    await gates[0].promise;
    listener.onSaved?.('file:///a.png');
    await gates[1].promise;
    // The second download failed; the third still arrives.
    listener.onSaved?.('file:///c.png');
    await gates[2].promise;
    throw new Error('connection reset');
  });

  let run!: Promise<void>;
  await act(async () => {
    run = actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(status).toMatchObject({ status: 'downloading', resultsKey: 'p3', generatedMedia: [], pendingResults: 3 });

  await act(async () => gates[0].resolve());
  expect(status).toMatchObject({ status: 'downloading', generatedMedia: ['file:///a.png'], pendingResults: 2 });

  await act(async () => gates[1].resolve());
  expect(status).toMatchObject({
    status: 'downloading',
    generatedMedia: ['file:///a.png', 'file:///c.png'],
    pendingResults: 1,
  });

  await act(async () => {
    gates[2].resolve();
    await run;
  });
  expect(status).toMatchObject({
    status: 'idle',
    resultsKey: 'p3',
    generatedMedia: ['file:///a.png', 'file:///c.png'],
    pendingResults: 0,
  });
  expect(mockListeners.has('p3')).toBe(false);
});

test('a new run clears its workflow’s lost run, and only that one', async () => {
  let actions!: ReturnType<typeof useGenerationActions>;
  const Probe = () => {
    actions = useGenerationActions();
    return null;
  };
  await act(async () => {
    create(createElement(GenerationProvider, null, createElement(Probe)));
  });
  useLostRunsStore.getState().markLost('server-1', 'workflow-1', { promptId: 'gone', lostAt: 1 });
  useLostRunsStore.getState().markLost('server-1', 'workflow-2', { promptId: 'gone-too', lostAt: 1 });

  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'p4', completion: Promise.resolve() });
  await act(async () => {
    await actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });

  expect(Object.keys(useLostRunsStore.getState().lost)).toEqual([lostRunKey('server-1', 'workflow-2')]);
});

test('cancel stops the named job only, and a failure reaches the caller without touching the run', async () => {
  let actions!: ReturnType<typeof useGenerationActions>;
  let status!: ReturnType<typeof useGenerationStatus>;
  const Probe = () => {
    actions = useGenerationActions();
    status = useGenerationStatus();
    return null;
  };
  await act(async () => {
    create(createElement(GenerationProvider, null, createElement(Probe)));
  });
  const completion = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'mine', completion: completion.promise });
  let run!: Promise<void>;
  await act(async () => {
    run = actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(status.status).toBe('queued');
  act(() => mockClient.submitPrompt.mock.calls.at(-1)![2].onExecutionStart());
  expect(status.status).toBe('generating');

  // Stopping some other job of this device leaves this screen's run as it is.
  await act(async () => {
    await actions.cancel('other-job');
  });
  expect(mockClient.interrupt).toHaveBeenLastCalledWith('other-job');
  expect(status.status).toBe('generating');

  mockClient.interrupt.mockRejectedValueOnce(new Error('Failed to stop the job (HTTP 502)'));
  await act(async () => {
    await expect(actions.cancel('mine')).rejects.toThrow('HTTP 502');
  });
  expect(status.status).toBe('generating');

  await act(async () => {
    completion.resolve();
    await run;
  });
});

test('the count beside Generate reads the server on entry and follows its status frames', async () => {
  let actions!: ReturnType<typeof useGenerationActions>;
  let queue!: ReturnType<typeof useGenerationQueue>;
  const Probe = () => {
    actions = useGenerationActions();
    queue = useGenerationQueue();
    return null;
  };
  // Another device has one job running and two waiting before this page opens.
  mockClient.getQueue.mockResolvedValueOnce({ queue_running: [['r']], queue_pending: [['a'], ['b']] });
  let tree!: ReturnType<typeof create>;
  await act(async () => {
    // The Run page's provider knows its server before anything is generated.
    const props = { serverId: 'server-1' } as ComponentProps<typeof GenerationProvider>;
    tree = create(createElement(GenerationProvider, props, createElement(Probe)));
  });
  expect(queue.queueRemaining).toBe(0);

  await act(async () => {
    await actions.refreshQueueCount();
  });
  expect(queue.queueRemaining).toBe(3);
  expect(mockClient.connect).toHaveBeenCalled();

  // The queue changes on the server: the socket's status frame carries it.
  await act(async () => {
    (mockClient.onQueueUpdate as (count: number) => void)(2);
  });
  expect(queue.queueRemaining).toBe(2);

  // What the Queue sheet reads sets the same count.
  mockClient.getQueue.mockResolvedValueOnce({ queue_running: [['r']], queue_pending: [] });
  await act(async () => {
    await actions.getQueue();
  });
  expect(queue.queueRemaining).toBe(1);

  // An unreachable server keeps the last count rather than claiming an empty queue.
  mockClient.getQueue.mockRejectedValueOnce(new Error('Network request failed'));
  await act(async () => {
    await actions.refreshQueueCount();
  });
  expect(queue.queueRemaining).toBe(1);

  // Leaving the page releases the listener it set.
  act(() => tree.unmount());
  expect(mockClient.onQueueUpdate).toBeUndefined();
});

test('Generate shows Submitting while the submit lock is held, and frees it on accept or refusal', async () => {
  let actions!: ReturnType<typeof useGenerationActions>;
  let queue!: ReturnType<typeof useGenerationQueue>;
  const Probe = () => {
    actions = useGenerationActions();
    queue = useGenerationQueue();
    return null;
  };
  await act(async () => {
    create(createElement(GenerationProvider, null, createElement(Probe)));
  });
  expect(queue.submitting).toBe(false);

  // The server takes its time to accept: the lock shows, and a second press sends nothing.
  const accept = deferred<{ promptId: string; completion: Promise<void> }>();
  mockClient.submitPrompt.mockReturnValueOnce(accept.promise);
  const calls = mockClient.submitPrompt.mock.calls.length;
  let first!: Promise<void>;
  await act(async () => {
    first = actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(queue.submitting).toBe(true);
  await act(async () => {
    await actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(mockClient.submitPrompt.mock.calls.length).toBe(calls + 1);

  // Accepted: free to queue the next run while this one renders.
  const completion = deferred<void>();
  await act(async () => {
    accept.resolve({ promptId: 'p-accept', completion: completion.promise });
  });
  expect(queue.submitting).toBe(false);

  // A refusal frees the lock too, so the user can retry.
  mockClient.submitPrompt.mockRejectedValueOnce(new Error('Prompt outputs failed validation'));
  await act(async () => {
    await actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  expect(queue.submitting).toBe(false);

  await act(async () => {
    completion.resolve();
    await first;
  });
});

test('queue counts and the submit lock never re-render the node cards or the result area', async () => {
  let status!: ReturnType<typeof useGenerationStatus>;
  let queue!: ReturnType<typeof useGenerationQueue>;
  let nodeRun!: ReturnType<typeof useGenerationNodeRun>;
  let actions!: ReturnType<typeof useGenerationActions>;
  const Probe = () => {
    status = useGenerationStatus();
    queue = useGenerationQueue();
    nodeRun = useGenerationNodeRun();
    actions = useGenerationActions();
    return null;
  };
  await act(async () => {
    create(createElement(GenerationProvider, null, createElement(Probe)));
  });
  // Attach the screen's client so status frames reach the provider.
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'p-q', completion: Promise.resolve() });
  await act(async () => {
    await actions.generate(WORKFLOW, 'workflow-1', 'server-1');
  });
  const statusBefore = status;
  const nodeRunBefore = nodeRun;
  await act(async () => {
    (mockClient.onQueueUpdate as (count: number) => void)(4);
  });
  expect(queue.queueRemaining).toBe(4);
  expect(status).toBe(statusBefore);
  expect(nodeRun).toBe(nodeRunBefore);
});

async function monitor(workflowId: string) {
  let state!: ReturnType<typeof useGenerationStatus>;
  let actions!: ReturnType<typeof useGenerationActions>;
  let progress!: ReturnType<typeof useGenerationProgress>;
  let failure: ReturnType<typeof useRunFailure>;
  const Probe = () => {
    state = useGenerationStatus();
    actions = useGenerationActions();
    progress = useGenerationProgress();
    failure = useRunFailure('server-1', workflowId);
    return null;
  };
  let ui!: ReturnType<typeof create>;
  await act(async () => {
    ui = create(createElement(GenerationProvider, null, createElement(Probe)));
  });
  const accepted = jest.fn();
  return {
    actions,
    accepted,
    get status() {
      return state;
    },
    get progress() {
      return progress;
    },
    get failure() {
      return failure;
    },
    submit: (data = WORKFLOW, retry?: typeof failure) =>
      actions.generate(data, workflowId, 'server-1', accepted, retry),
    close: () => act(() => ui.unmount()),
  };
}

test('one job can wait while the other advances, repeated node notifications keep progress, late callbacks are ignored', async () => {
  const ui = await monitor('same-node');
  const finishA = deferred<void>();
  const finishB = deferred<void>();
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'A', completion: finishA.promise });
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'B', completion: finishB.promise });
  let a!: Promise<void>;
  let b!: Promise<void>;
  await act(async () => {
    a = ui.submit();
  });
  expect(ui.accepted).toHaveBeenCalledWith('A');
  const first = mockClient.submitPrompt.mock.calls.at(-1)![2];
  act(() => {
    first.onNodeStart('57');
    first.onProgress(15, 20);
    first.onNodeStart('57');
  });
  const old = ui.status.activeRunId;
  await act(async () => {
    b = ui.submit();
  });
  const second = mockClient.submitPrompt.mock.calls.at(-1)![2];
  expect(ui.status).toMatchObject({ currentNodeId: '57', activeRunId: old, outstanding: 2 });
  expect(ui.progress.progress).toEqual({ value: 15, max: 20 });
  await act(async () => {
    finishA.resolve();
    await a;
  });
  expect(ui.status.activeRunId).not.toEqual(old);
  expect(ui.progress.progress).toEqual({ value: 0, max: 0 });
  act(() => {
    second.onNodeStart('57');
    second.onProgress(1, 20);
    first.onProgress(20, 20);
  });
  expect(ui.progress.progress).toEqual({ value: 1, max: 20 });
  act(() => second.onNodeStart('58'));
  expect(ui.progress.progress).toEqual({ value: 0, max: 0 });
  await act(async () => {
    finishB.resolve();
    await b;
  });
  expect(ui.status).toMatchObject({ outstanding: 0, status: 'idle' });
  ui.close();
});

test('rejection links to the exact duplicate node, keeps the old image and never reports acceptance', async () => {
  const ui = await monitor('rejected');
  act(() => ui.actions.setGeneratedMedia({ resultsKey: 'previous', generatedMedia: ['old'] }));
  mockClient.submitPrompt.mockRejectedValueOnce(
    new PromptRejectedError(
      'Missing checkpoint',
      JSON.stringify({ node_errors: { '3': { errors: [] }, '8:4': { errors: [{ message: 'missing' }] } } }),
    ),
  );
  await act(async () => {
    await ui.submit();
  });
  expect(ui.accepted).not.toHaveBeenCalled();
  expect(ui.failure).toMatchObject({ kind: 'rejected', nodeId: '8:4', retryable: false });
  expect(ui.status.generatedMedia).toEqual(['old']);
  ui.close();
});

test('retry sends the failed snapshot with the original seed and does not overwrite edits', async () => {
  const ui = await monitor('retry');
  const graph = { '57': { ...WORKFLOW['1'], inputs: { seed: 3821, cfg: 3 } } };
  const edited = { '57': { ...WORKFLOW['1'], inputs: { seed: 1000, cfg: 9 } } };
  mockClient.submitPrompt.mockImplementationOnce(async () => ({
    promptId: 'failed',
    completion: Promise.reject(new ExecutionError('Interrupted', '57')),
  }));
  await act(async () => {
    await ui.submit(graph);
  });
  expect(ui.failure).toMatchObject({ kind: 'failed', nodeId: '57', retryable: true });
  const failure = ui.failure;
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'retry', completion: Promise.resolve() });
  await act(async () => {
    await ui.submit(edited, failure);
  });
  expect(mockClient.submitPrompt.mock.calls.at(-1)![0]).toEqual(graph);
  expect(edited['57'].inputs).toEqual({ seed: 1000, cfg: 9 });
  expect(ui.failure).toBeUndefined();
  const calls = mockClient.submitPrompt.mock.calls.length;
  await act(async () => {
    await ui.submit(edited, failure);
  });
  expect(mockClient.submitPrompt).toHaveBeenCalledTimes(calls);
  ui.close();
});

test('no output offers a review, an unconfirmed submission cannot be blindly duplicated', async () => {
  const ui = await monitor('safe-retry');
  jest.mocked(finalizeJob).mockResolvedValueOnce([]);
  mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'empty', completion: Promise.resolve() });
  await act(async () => {
    await ui.submit();
  });
  expect(ui.failure).toMatchObject({ kind: 'failed', repair: 'outputs', retryable: false });
  const calls = mockClient.submitPrompt.mock.calls.length;
  mockHost = 'other';
  await act(async () => {
    await ui.submit(WORKFLOW, ui.failure);
  });
  expect(mockClient.submitPrompt).toHaveBeenCalledTimes(calls);
  mockHost = 'studio';
  mockClient.submitPrompt.mockRejectedValueOnce(new Error('connection closed'));
  await act(async () => {
    await ui.submit();
  });
  expect(ui.failure).toMatchObject({ kind: 'uncertain', retryable: false });
  const count = mockClient.submitPrompt.mock.calls.length;
  mockRegistry.jobs.push(mockRegistry.addJob.mock.calls.at(-1)![0]);
  try {
    await act(async () => {
      await ui.submit();
    });
    expect(mockClient.submitPrompt).toHaveBeenCalledTimes(count);
  } finally {
    mockRegistry.jobs.length = 0;
    ui.close();
  }
});

test('a late Run acceptance rekeys only its own job even when the replacement has the same prompt ID', async () => {
  const ui = await monitor('late-acceptance');
  mockSlot = 'first';
  mockClient.submitPrompt.mockImplementationOnce(async () => {
    mockSlot = 'second';
    return { promptId: 'same', completion: Promise.reject(new Error('old connection')) };
  });
  jest.mocked(finalizeJob).mockClear();
  try {
    await act(async () => {
      await ui.submit();
    });
    const original = mockRegistry.addJob.mock.calls.at(-1)![0];
    expect(original.destination).toBe('first');
    expect(mockRegistry.replaceJobId).toHaveBeenLastCalledWith('server-1', original.promptId, 'same', 'first');
    expect(ui.accepted).not.toHaveBeenCalled();
    expect(ui.failure).toBeUndefined();
    expect(finalizeJob).not.toHaveBeenCalled();
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'same', completion: Promise.resolve() });
    await act(async () => {
      await ui.submit();
    });
    expect(ui.accepted).toHaveBeenCalledTimes(1);
    expect(finalizeJob).toHaveBeenCalledWith(
      expect.objectContaining({ promptId: 'same', destination: 'second' }),
      expect.anything(),
    );
  } finally {
    ui.close();
    mockSlot = undefined;
  }
});

test.each(['storage', 'connection'])('no Run placeholder is left when %s fails before the request', async (cause) => {
  const ui = await monitor('never-sent');
  mockSlot = 'first';
  const submitted = mockClient.submitPrompt.mock.calls.length;
  mockFlush.mockImplementationOnce(async () => {
    if (cause === 'storage') throw new Error('write failed');
    mockSlot = 'second';
  });
  try {
    await act(async () => {
      await ui.submit();
    });
    const original = mockRegistry.addJob.mock.calls.at(-1)![0];
    expect(mockRegistry.removeJob).toHaveBeenLastCalledWith('server-1', original.promptId, 'first');
    expect(mockClient.submitPrompt).toHaveBeenCalledTimes(submitted);
    expect(ui.accepted).not.toHaveBeenCalled();
  } finally {
    ui.close();
    mockSlot = undefined;
  }
});

describe('Reuse a saved result', () => {
  const serverId = 'server-1';
  const asset = { id: 'frame-2' };
  const original = { '2': { class_type: 'KSampler', inputs: { seed: 99, steps: 22 }, id: '2', _meta: undefined } };
  const start = async (binding: string) => {
    const live = { ...original, '2': { ...original['2'], inputs: { seed: 10, steps: 36 } } };
    mockLibrary.push({ id: binding, serverId, data: live });
    const ui = await monitor(binding);
    let valid = true;
    const release = mountRunDraft(serverId, binding, asset, original, () => valid)!;
    const graph = () => getRunDraft(serverId, binding, asset.id)!;
    const generate = () => ui.actions.generate(graph(), binding, serverId, ui.accepted, undefined, asset.id);
    mockClient.ensureLive.mockClear();
    mockUsage.mockClear();
    mockClient.submitPrompt.mockClear();
    mockRegistry.addJob.mockClear();
    return {
      generate,
      live,
      expire: () => {
        valid = false;
      },
      edit: () => updateRunDraft(serverId, binding, asset.id, [{ nodeId: '2', inputKey: 'steps', value: 27 }]),
      close: () => {
        release();
        ui.close();
        mockLibrary.pop();
      },
    };
  };
  test('submits the edited copy and exact seed, keeps real ownership and does not touch either source', async () => {
    const draft = await start('bound');
    mockClient.submitPrompt.mockResolvedValueOnce({ promptId: 'draft-one', completion: Promise.resolve() });
    try {
      draft.edit();
      await act(async () => {
        await draft.generate();
      });
      const sent = mockClient.submitPrompt.mock.calls[0]?.[0];
      expect(sent?.['2']?.inputs).toEqual({ seed: 99, steps: 27 });
      expect(mockRegistry.addJob).toHaveBeenCalledWith(
        expect.objectContaining({ workflowId: 'bound', serverId, workflowSnapshot: sent }),
      );
      expect(mockUsage).not.toHaveBeenCalled();
      expect(draft.live['2'].inputs).toEqual({ seed: 10, steps: 36 });
      expect(original['2'].inputs).toEqual({ seed: 99, steps: 22 });
    } finally {
      draft.close();
    }
  });
  test.each(['expire', 'edit'] as const)(
    'an address or asset change during submission stops before send (%s)',
    async (action) => {
      const draft = await start('replaced');
      const live = deferred<boolean>();
      mockClient.ensureLive.mockReturnValueOnce(live.promise);
      try {
        await act(async () => {
          const submitted = draft.generate();
          await Promise.resolve();
          await Promise.resolve();
          expect(mockClient.ensureLive).toHaveBeenCalled();
          draft[action]();
          live.resolve(true);
          await submitted;
        });
        expect(mockClient.submitPrompt).not.toHaveBeenCalled();
        expect(mockRegistry.addJob).not.toHaveBeenCalled();
      } finally {
        draft.close();
      }
    },
  );
});
