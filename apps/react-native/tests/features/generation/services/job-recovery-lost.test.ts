/**
 * A run the server confirms it no longer has stays recorded on its workflow after the toast fades, until it is
 * dismissed or another run starts there. Only a confirmed loss counts: an unreachable server, a job still queued
 * or one inside the grace period never does. Nothing is resubmitted.
 */
import { reconcileAll } from '@/features/generation/services/job-recovery';
import { lostRunKey, showLostRunsOnScreen, useLostRunsStore } from '@/features/generation/stores/lost-runs-store';
import { showToast } from '@/utils/toast';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));
jest.mock('@/utils/diagnostics', () => ({ diag: jest.fn(), redactUrl: (url: string) => url }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: jest.fn(async () => {}) }));
jest.mock('@/services/secrets/startup', () => ({ secretsReady: async () => {} }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: {
    getState: () => ({ servers: [{ id: 'server-1', host: 'test', port: 8188, useSSL: 'Never' }] }),
    persist: { hasHydrated: () => true, onFinishHydration: () => () => {} },
  },
}));

const mockJobs: { promptId: string; serverId: string; workflowId: string; queuedAt: number }[] = [];
const mockRemoveJob = jest.fn((serverId: string, promptId: string) => {
  const index = mockJobs.findIndex((job) => job.serverId === serverId && job.promptId === promptId);
  if (index >= 0) mockJobs.splice(index, 1);
});
jest.mock('@/features/generation/stores/pending-jobs-store', () => ({
  getPendingJobs: (serverId?: string) => mockJobs.filter((job) => !serverId || job.serverId === serverId),
  usePendingJobsStore: {
    getState: () => ({ removeJob: mockRemoveJob }),
    persist: { hasHydrated: () => true, onFinishHydration: () => () => {} },
  },
}));

const mockGetHistory = jest.fn();
const mockGetQueue = jest.fn();
const mockSubmit = jest.fn();
jest.mock('@/services/comfy-client', () => ({
  ComfyClient: jest.fn().mockImplementation(() => ({
    getHistory: (...args: unknown[]) => mockGetHistory(...args),
    getQueue: (...args: unknown[]) => mockGetQueue(...args),
    submitPrompt: (...args: unknown[]) => mockSubmit(...args),
    lossCheck: () => () => true,
    disconnect: jest.fn(),
  })),
  classifyHistoryEntry: jest.fn(),
  errorMessageFromEntry: jest.fn(),
}));

const LONG_AGO = Date.now() - 5 * 60_000;
const lostOn = (workflowId: string) => useLostRunsStore.getState().lost[lostRunKey('server-1', workflowId)];

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
  mockJobs.splice(0);
  mockRemoveJob.mockClear();
  mockGetHistory.mockReset();
  mockGetQueue.mockReset();
  (showToast.error as jest.Mock).mockClear();
  useLostRunsStore.setState({ lost: {} });
});

afterEach(() => {
  jest.clearAllTimers();
  jest.useRealTimers();
});

test('a confirmed loss stays on its workflow after the toast, and nothing is resubmitted', async () => {
  mockJobs.push({ promptId: 'p1', serverId: 'server-1', workflowId: 'wf-a', queuedAt: LONG_AGO });
  mockGetHistory.mockResolvedValue({});
  mockGetQueue.mockResolvedValue({ queue_running: [], queue_pending: [] });

  await reconcileAll();

  expect(mockRemoveJob).toHaveBeenCalledWith('server-1', 'p1', undefined);
  expect(showToast.error).toHaveBeenCalledWith('Generation lost', expect.any(String));
  expect(lostOn('wf-a')).toMatchObject({ promptId: 'p1' });
  expect(lostOn('wf-b')).toBeUndefined();
  expect(mockSubmit).not.toHaveBeenCalled();

  // Dismissal (or the next run) clears it.
  useLostRunsStore.getState().clear('server-1', 'wf-a');
  expect(lostOn('wf-a')).toBeUndefined();
});

test('with its Run page on screen, a loss shows inline only: no toast repeats it', async () => {
  mockJobs.push(
    { promptId: 'p1', serverId: 'server-1', workflowId: 'wf-a', queuedAt: LONG_AGO },
    { promptId: 'p2', serverId: 'server-1', workflowId: 'wf-b', queuedAt: LONG_AGO },
  );
  mockGetHistory.mockResolvedValue({});
  mockGetQueue.mockResolvedValue({ queue_running: [], queue_pending: [] });
  const leave = showLostRunsOnScreen('server-1', 'wf-a');

  try {
    await reconcileAll();
  } finally {
    leave();
  }

  // Both are recorded; only the one whose page isn't open gets a toast.
  expect(lostOn('wf-a')).toMatchObject({ promptId: 'p1' });
  expect(lostOn('wf-b')).toMatchObject({ promptId: 'p2' });
  expect(showToast.error).toHaveBeenCalledTimes(1);
});

test('an unreachable server is never a loss', async () => {
  mockJobs.push({ promptId: 'p1', serverId: 'server-1', workflowId: 'wf-a', queuedAt: LONG_AGO });
  mockGetHistory.mockRejectedValue(new Error('Network request failed'));
  mockGetQueue.mockRejectedValue(new Error('Network request failed'));

  await reconcileAll();

  expect(mockRemoveJob).not.toHaveBeenCalled();
  expect(lostOn('wf-a')).toBeUndefined();
  expect(showToast.error).not.toHaveBeenCalled();
});

test('a job still queued, or inside the grace period, is not lost', async () => {
  mockJobs.push(
    { promptId: 'queued', serverId: 'server-1', workflowId: 'wf-a', queuedAt: LONG_AGO },
    { promptId: 'fresh', serverId: 'server-1', workflowId: 'wf-b', queuedAt: Date.now() },
  );
  mockGetHistory.mockResolvedValue({});
  mockGetQueue.mockResolvedValue({ queue_running: [[0, 'queued']], queue_pending: [] });

  await reconcileAll();

  expect(mockRemoveJob).not.toHaveBeenCalled();
  expect(useLostRunsStore.getState().lost).toEqual({});
});

test('a successful lookup for one prompt never turns a failed sibling lookup into a loss', async () => {
  mockJobs.push(
    { promptId: 'unreachable', serverId: 'server-1', workflowId: 'wf-a', queuedAt: LONG_AGO },
    { promptId: 'missing', serverId: 'server-1', workflowId: 'wf-b', queuedAt: LONG_AGO },
  );
  mockGetHistory.mockRejectedValueOnce(new Error('disconnected')).mockResolvedValue({});
  mockGetQueue.mockResolvedValue({ queue_running: [], queue_pending: [] });
  await reconcileAll();
  expect(mockRemoveJob).toHaveBeenCalledTimes(1);
  expect(mockRemoveJob).toHaveBeenCalledWith('server-1', 'missing', undefined);
  expect(lostOn('wf-a')).toBeUndefined();
  expect(lostOn('wf-b')).toMatchObject({ promptId: 'missing' });
});
