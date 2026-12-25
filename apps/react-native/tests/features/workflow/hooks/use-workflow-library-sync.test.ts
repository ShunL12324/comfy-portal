import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Server } from '@/features/server/types';
import { useWorkflowLibrarySync } from '@/features/workflow/hooks/use-workflow-library-sync';
import { syncWorkflows, type WorkflowSyncResult } from '@/features/workflow/services/sync-workflows';
import { showToast } from '@/utils/toast';

const source: Server = { id: 'A', name: 'Studio', host: 'studio.local', port: 8188, useSSL: 'Auto', status: 'online' };
let mockServer: Server = source;
let mockKeysReady = true;
const mockCheck = jest.fn<Promise<void>, [string]>();
const mockRestore = jest.fn();

function mockPersistence() {
  return { hasHydrated: () => true, onHydrate: () => () => {}, onFinishHydration: () => () => {} };
}
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: {
    getState: () => ({ servers: [mockServer], observeServer: mockCheck }),
    persist: mockPersistence(),
  },
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: { getState: () => ({ restoreHiddenServerWorkflow: mockRestore }), persist: mockPersistence() },
}));
jest.mock('@/features/keys/stores/key-index-store', () => ({ useKeysReady: () => mockKeysReady }));
jest.mock('@/features/workflow/services/sync-workflows', () => ({ syncWorkflows: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => jest.requireActual('react').useEffect(callback, [callback]),
}));

const sync = jest.mocked(syncWorkflows);
const ready = { state: 'ready' } as const;
let renderer: ReactTestRenderer;
function Probe(_props: { result: ReturnType<typeof useWorkflowLibrarySync> }) {
  return null;
}
function Library({ server }: { server: Server }) {
  return createElement(Probe, { result: useWorkflowLibrarySync(server) });
}
const current = () => renderer.root.findByType(Probe).props.result as ReturnType<typeof useWorkflowLibrarySync>;
async function render() {
  await act(async () => {
    renderer = create(createElement(Library, { server: mockServer }));
  });
}
async function update(server: Server) {
  mockServer = server;
  await act(async () => renderer.update(createElement(Library, { server })));
}
function deferred() {
  let finish!: (result: WorkflowSyncResult) => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<WorkflowSyncResult>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { promise, finish, fail };
}
beforeEach(() => {
  jest.resetAllMocks();
  mockKeysReady = true;
  mockServer = source;
  mockCheck.mockResolvedValue(undefined);
  sync.mockResolvedValue(ready);
});
afterEach(() => act(() => renderer.unmount()));

test('credentials gate the first listing; a name change does not refetch and pull refresh does not probe', async () => {
  mockKeysReady = false;
  await render();
  expect(sync).not.toHaveBeenCalled();
  mockKeysReady = true;
  await update(source);
  expect(sync).toHaveBeenCalledTimes(1);
  await update({ ...source, name: 'Renamed', latency: 10 });
  expect(sync).toHaveBeenCalledTimes(1);
  const pending = deferred();
  sync.mockReturnValueOnce(pending.promise);
  act(() => {
    void current().refresh();
    void current().refresh();
  });
  expect(current().refreshing).toBe(true);
  await act(async () => pending.finish(ready));
  expect(sync).toHaveBeenCalledTimes(2);
  expect(mockCheck).not.toHaveBeenCalled();
  expect(current()).toMatchObject({ syncState: 'ready', refreshing: false });
});

test('the original server read cannot change the result after an address edit', async () => {
  const a = deferred();
  sync.mockReturnValueOnce(a.promise).mockResolvedValueOnce({ state: 'unsupported' });
  await render();
  await update({ ...source, host: 'new-address' });
  expect(current().syncState).toBe('unsupported');
  await act(async () => a.fail(new Error('old timeout')));
  expect(current().syncState).toBe('unsupported');
  expect(showToast.error).not.toHaveBeenCalled();
});

test('a restore during a listing reruns discovery after the skipped file can be included', async () => {
  const first = deferred();
  sync.mockReturnValueOnce(first.promise);
  await render();
  await act(async () => {
    await current().restore('Lighthouse.json');
  });
  expect(mockRestore).toHaveBeenCalledWith('A', 'Lighthouse.json');
  expect(sync).toHaveBeenCalledTimes(1);
  await act(async () => first.finish(ready));
  expect(sync).toHaveBeenCalledTimes(2);
  expect(current().syncState).toBe('ready');
});

test('retry distinguishes no answer from a listing failure and can recover', async () => {
  mockServer = { ...source, status: 'offline' };
  sync.mockRejectedValueOnce(new Error('offline'));
  await render();
  expect(mockCheck).toHaveBeenCalledTimes(1);
  expect(current().syncState).toBe('error');
  await act(async () => current().retry());
  expect(showToast.error).toHaveBeenCalledWith('Still can’t reach Studio', expect.any(String));
  expect(sync).toHaveBeenCalledTimes(1);
  mockCheck.mockImplementationOnce(async () => {
    mockServer = source;
  });
  sync.mockRejectedValueOnce(new Error('cannot list'));
  await act(async () => current().retry());
  expect(showToast.success).toHaveBeenCalledWith('Connected to Studio');
  expect(current().syncState).toBe('error');
  await act(async () => current().reread());
  expect(current().syncState).toBe('ready');
  expect(mockCheck).toHaveBeenCalledTimes(3);
});
