import { finalizeJob, reconcileAll, watchJobOutputs } from '@/features/generation/services/job-recovery';
import { usePendingJobsStore, getPendingJobs } from '@/features/generation/stores/pending-jobs-store';
import { useLostRunsStore } from '@/features/generation/stores/lost-runs-store';
import { ComfyClient } from '@/services/comfy-client';
import type { Server } from '@/features/server/types';

const first: Server = {
  id: 's',
  host: 'studio.invalid',
  port: 8188,
  useSSL: 'Never',
  name: 'A',
  token: 'fake-a',
  status: 'online',
};
const other: Server = { ...first, host: 'other.invalid', name: 'B', tokenSlot: 'second', token: 'fake-b' };
const job = { serverId: 's', workflowId: 'wf', queuedAt: 1, promptId: 'same' };
const replacement = { ...job, destination: 'second' };
let mockServer: Server | undefined;
const mockHistory = jest.fn();
const mockQueue = jest.fn();
const mockDownload = jest.fn();
const mockSave = jest.fn();
const mockRead = jest.fn();
const mockCommit = jest.fn();
const mockToast = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/toast', () => ({ showToast: { error: (...args: unknown[]) => mockToast(...args) } }));
jest.mock('@/utils/diagnostics', () => ({ diag: jest.fn() }));
jest.mock('@/services/secrets/startup', () => ({ secretsReady: async () => {} }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: async () => {} }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: {
    getState: () => ({ servers: mockServer ? [mockServer] : [] }),
    persist: { hasHydrated: () => true },
  },
}));
jest.mock('@/services/image-storage', () => ({
  getGeneratedMedia: (...args: unknown[]) => mockRead(...args),
  beginMediaSaveBatch: () => ({ save: mockSave, commit: mockCommit }),
}));
jest.mock('@/services/comfy-client', () => ({
  ComfyClient: jest.fn().mockImplementation((options: unknown) => ({
    getHistory: (id: string) => mockHistory(id, options),
    getQueue: () => mockQueue(options),
    lossCheck: () => () => true,
    disconnect: jest.fn(),
    fetchAndDownloadResults: (...args: unknown[]) => mockDownload(...args),
  })),
  classifyHistoryEntry: () => 'success',
}));

beforeEach(async () => {
  await usePendingJobsStore.persist.rehydrate();
  usePendingJobsStore.setState({ jobs: [] });
  useLostRunsStore.setState({ lost: {} });
  mockServer = first;
  jest.clearAllMocks();
  mockHistory.mockReset().mockResolvedValue({});
  mockQueue.mockReset().mockResolvedValue({ queue_pending: [], queue_running: [] });
  mockDownload.mockReset().mockResolvedValue({ found: true });
  mockRead.mockReset().mockResolvedValue([]);
  mockSave.mockReset().mockImplementation(async ({ mediaUrl }) => ({ path: mediaUrl }));
});
afterEach(async () => {
  usePendingJobsStore.setState({ jobs: [] });
  await reconcileAll();
});

test('legacy jobs are dormant after a move, but the original address accepts renames and fresh credentials', async () => {
  usePendingJobsStore.getState().addJob(job);
  mockServer = other;
  await reconcileAll();
  expect(mockHistory).not.toHaveBeenCalled();
  expect(mockQueue).not.toHaveBeenCalled();
  expect(getPendingJobs()).toEqual([job]);
  expect(mockToast).not.toHaveBeenCalled();
  expect(useLostRunsStore.getState().lost).toEqual({});
  // An address round trip still has a fresh revision even when every URL field matches.
  mockServer = { ...first, tokenSlot: 'third' };
  await reconcileAll();
  expect(mockHistory).not.toHaveBeenCalled();
  mockServer = { ...first, name: 'Studio', token: 'rotated' };
  mockHistory.mockResolvedValue({ same: { outputs: {} } });
  await reconcileAll();
  expect(mockHistory).toHaveBeenCalledWith('same', expect.objectContaining({ host: first.host, token: 'rotated' }));
  expect(mockDownload).toHaveBeenCalledTimes(1);
  expect(getPendingJobs()).toEqual([]);
});

test('a late queue response from A cannot mark the same ID lost on B or remove its pending record', async () => {
  usePendingJobsStore.getState().addJob(job);
  mockQueue.mockImplementationOnce(async () => {
    mockServer = other;
    usePendingJobsStore.getState().addJob(replacement);
    return { queue_pending: [], queue_running: [] };
  });
  await reconcileAll();
  expect(getPendingJobs()).toEqual([job, replacement]);
  expect(mockToast).not.toHaveBeenCalled();
  expect(useLostRunsStore.getState().lost).toEqual({});
  mockHistory.mockResolvedValue({ same: { outputs: {} } });
  await reconcileAll();
  expect(getPendingJobs()).toEqual([job]);
  expect(mockHistory).toHaveBeenLastCalledWith(
    'same',
    expect.objectContaining({ host: other.host, token: other.token }),
  );
});

test('address change while the media index is loading creates no stale download', async () => {
  mockRead.mockImplementationOnce(async () => {
    mockServer = other;
    return [];
  });
  await expect(finalizeJob(job)).resolves.toBeNull();
  expect(mockDownload).not.toHaveBeenCalled();
  expect(ComfyClient).not.toHaveBeenCalled();
});

test('a saving A cannot notify B, block its downloads, reuse its files, or retire its same-numbered job', async () => {
  const store = usePendingJobsStore.getState();
  store.addJob(job);
  store.addJob(replacement);
  const heardA = jest.fn();
  const heardB = jest.fn();
  const stopA = watchJobOutputs('s', 'same', { onSaved: heardA });
  const stopB = watchJobOutputs('s', 'same', { onSaved: heardB }, 'second');
  let release!: () => void;
  const saving = new Promise<void>((resolve) => {
    release = resolve;
  });
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const sourceId = '["out.png","","output"]';
  mockDownload.mockImplementation(async (_id, _events, skipped, save) => {
    expect(skipped.size).toBe(0);
    await save(mockServer === first ? 'file:///a.png' : 'file:///b.png', sourceId, '8');
    return { found: true };
  });
  mockSave.mockImplementationOnce(async ({ mediaUrl }) => {
    entered();
    await saving;
    return { path: mediaUrl };
  });
  const old = finalizeJob(job);
  await started;
  mockServer = other;
  mockRead.mockResolvedValue([{ metadata: { sourceId, promptId: 'same' } }]);
  const next = finalizeJob(replacement);
  await expect(next).resolves.toEqual(['file:///b.png']);
  expect(heardB).toHaveBeenCalledWith('file:///b.png');
  expect(getPendingJobs()).toEqual([job]);
  store.addJob(replacement);
  release();
  await expect(old).resolves.toBeNull();
  expect(heardA).not.toHaveBeenCalled();
  expect(heardB).toHaveBeenCalledTimes(1);
  expect(mockCommit).toHaveBeenCalledTimes(2);
  expect(getPendingJobs()).toContainEqual(replacement);
  stopA();
  stopB();
});

test('a long run finishes between the history and queue lookups and its media is saved once', async () => {
  usePendingJobsStore.getState().addJob(job);
  mockQueue.mockImplementationOnce(async () => {
    mockHistory.mockResolvedValue({ same: { outputs: { '8': { images: [{ filename: 'finished.png' }] } } } });
    return { queue_running: [], queue_pending: [] };
  });
  mockDownload.mockImplementationOnce(async (_id, _callbacks, _saved, save) => {
    await save('file:///finished.png', 'finished.png', '8');
    return { found: true };
  });
  await reconcileAll();
  await reconcileAll();
  expect(mockHistory).toHaveBeenCalledTimes(2);
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledWith(
    expect.objectContaining({ promptId: 'same', mediaUrl: 'file:///finished.png' }),
  );
  expect(getPendingJobs()).toEqual([]);
  expect(mockToast).not.toHaveBeenCalled();
  expect(useLostRunsStore.getState().lost).toEqual({});
});

test('history confirmation failure leaves the run recoverable and a later confirmed loss reports only once', async () => {
  usePendingJobsStore.getState().addJob(job);
  mockHistory.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline'));
  await reconcileAll();
  expect(getPendingJobs()).toEqual([job]);
  expect(mockToast).not.toHaveBeenCalled();
  expect(useLostRunsStore.getState().lost).toEqual({});
  await reconcileAll();
  await reconcileAll();
  expect(getPendingJobs()).toEqual([]);
  expect(mockToast).toHaveBeenCalledTimes(1);
  expect(mockToast).toHaveBeenCalledWith('Generation lost', expect.any(String));
  expect(mockHistory).toHaveBeenCalledTimes(4);
});

test('neither a stale recheck nor a live save that wins the race may report a loss', async () => {
  usePendingJobsStore.getState().addJob(job);
  mockHistory.mockResolvedValueOnce({}).mockImplementationOnce(async () => {
    mockServer = other;
    usePendingJobsStore.getState().addJob(replacement);
    return {};
  });
  await reconcileAll();
  expect(getPendingJobs()).toEqual([job, replacement]);
  mockHistory.mockResolvedValueOnce({}).mockImplementationOnce(async () => {
    await finalizeJob(replacement);
    return {};
  });
  await reconcileAll();
  expect(getPendingJobs()).toEqual([job]);
  expect(mockToast).not.toHaveBeenCalled();
  expect(useLostRunsStore.getState().lost).toEqual({});
});

test('a new interrupted submission joining an older recovery pass gets its own automatic check', async () => {
  jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
  try {
    const incoming = { ...job, promptId: 'late' };
    usePendingJobsStore.getState().addJob(job);
    mockHistory
      .mockImplementationOnce(async () => {
        usePendingJobsStore.getState().addJob(incoming);
        void reconcileAll();
        return { same: { outputs: {} } };
      })
      .mockResolvedValueOnce({ late: { outputs: {} } });
    await reconcileAll();
    expect(getPendingJobs()).toEqual([incoming]);
    await jest.advanceTimersByTimeAsync(5_000);
    expect(mockHistory).toHaveBeenCalledWith('late', expect.anything());
    expect(mockDownload).toHaveBeenCalledTimes(2);
    expect(getPendingJobs()).toEqual([]);
  } finally {
    jest.useRealTimers();
  }
});
