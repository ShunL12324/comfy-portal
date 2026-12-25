import { useServersStore } from '@/features/server/stores/server-store';
import { checkServerStatus, checkMultipleServers, syncServerModels } from '@/features/server/utils/server-sync';
import { serverMenuCaption } from '@/features/server/utils/server-summary';
import { syncWorkflows } from '@/features/workflow/services/sync-workflows';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { listWorkflows, getAndConvertWorkflow } from '@/services/comfy-api';
import type { Server } from '@/features/server/types';

// Expo's Jest UUID implementation is empty. Every destination needs a distinct slot.
jest.mock('@/utils/uuid', () => {
  let serial = 0;
  return { generateUUID: () => 'server-test-' + ++serial };
});
jest.mock('@/features/server/utils/server-sync', () => ({
  checkServerStatus: jest.fn(),
  checkMultipleServers: jest.fn(),
  syncServerModels: jest.fn(),
}));
jest.mock('@/services/comfy-api', () => ({
  listWorkflows: jest.fn(),
  getAndConvertWorkflow: jest.fn(),
  WorkflowExtensionUnavailableError: class extends Error {},
}));

const state = useServersStore.getState;
const first = () => state().servers[0];
const model = (name: string) => ({ name, type: 'checkpoints', hasPreview: false });
const listing = (name: string) => [{ folder: 'checkpoints', models: [model(name)] }];
const initial: Server = {
  id: 'studio',
  name: 'Studio',
  host: 'a',
  port: 8188,
  useSSL: 'Auto',
  status: 'online',
  gpuNames: ['RTX 4060'],
  gpuName: 'RTX 4060',
  latency: 5,
  lastModelSync: Date.now(),
  models: [model('cached')],
  CPEEnable: true,
};
const { id } = initial;
const check = jest.mocked(checkServerStatus);
const scan = jest.mocked(syncServerModels);
const list = jest.mocked(listWorkflows);
const workflow = useWorkflowStore.getState;
const file = { filename: 'Studio.json', modified: 10, size: 128 };
function deferred<T>() {
  let finish!: (value: T) => void;
  const wait = new Promise<T>((resolve) => {
    finish = resolve;
  });
  return { wait, finish };
}

beforeEach(async () => {
  jest.resetAllMocks();
  await Promise.all([useServersStore.persist.rehydrate(), useWorkflowStore.persist.rehydrate()]);
  useServersStore.setState({ servers: [{ ...initial }] });
  useWorkflowStore.setState({ assets: [], bindings: [], workflow: [], hiddenServerWorkflows: {}, lastServerSync: {} });
  check.mockResolvedValue({ status: 'online', latency: 32, gpuName: 'A100' });
  scan.mockResolvedValue(listing('B'));
  list.mockResolvedValue([file]);
  jest.mocked(getAndConvertWorkflow).mockResolvedValue({ '1': { class_type: 'KSampler', inputs: { seed: 7 } } });
});

test('B can refresh while A is still reading. Late responses from A never replace status, models or workflow data', async () => {
  const statusA = deferred<Awaited<ReturnType<typeof check>>>();
  const modelsA = deferred<Awaited<ReturnType<typeof scan>>>();
  const workflowsA = deferred<Awaited<ReturnType<typeof list>>>();
  check.mockReturnValueOnce(statusA.wait);
  scan.mockReturnValueOnce(modelsA.wait);
  list.mockReturnValueOnce(workflowsA.wait);
  const pending = [state().refreshServer(id), state().syncModels(id, { refreshPreviews: true }), syncWorkflows(id)];
  state().updateServer(id, { host: 'b' });
  expect(first()).toMatchObject({
    host: 'b',
    status: 'offline',
    gpuNames: undefined,
    models: undefined,
    lastModelSync: undefined,
  });
  await Promise.all([state().refreshServer(id), syncWorkflows(id)]);
  expect(scan).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledTimes(2);
  const saved = workflow().workflow[0];
  expect(saved.data['1'].inputs.seed).toBe(7);
  statusA.finish({ status: 'offline' });
  modelsA.finish(listing('A'));
  workflowsA.finish([]);
  await Promise.all(pending);
  expect(first()).toMatchObject({ status: 'online', latency: 32, gpuName: 'A100', models: [model('B')] });
  expect(workflow().workflow[0]).toBe(saved);
  expect(saved.serverSync?.sourceMissing).toBe(false);
  expect(scan).toHaveBeenCalledTimes(2);
});

test('late A cleanup cannot release B’s request while other callers still share it', async () => {
  const a = deferred<Awaited<ReturnType<typeof scan>>>();
  const b = deferred<Awaited<ReturnType<typeof scan>>>();
  const listA = deferred<Awaited<ReturnType<typeof list>>>();
  const listB = deferred<Awaited<ReturnType<typeof list>>>();
  scan.mockReturnValueOnce(a.wait).mockReturnValueOnce(b.wait);
  list.mockReturnValueOnce(listA.wait).mockReturnValueOnce(listB.wait);
  const old = [state().syncModels(id), syncWorkflows(id)];
  state().updateServer(id, { port: 8189 });
  const fresh = [state().ensureModelsFresh(id), syncWorkflows(id)];
  a.finish(listing('A'));
  listA.finish([]);
  await Promise.all(old);
  expect(first().models).toBeUndefined();
  const again = [state().ensureModelsFresh(id), syncWorkflows(id)];
  expect(scan).toHaveBeenCalledTimes(2);
  expect(list).toHaveBeenCalledTimes(2);
  b.finish(listing('B'));
  listB.finish([file]);
  await Promise.all([...fresh, ...again]);
  expect(first().models).toEqual([model('B')]);
  expect(workflow().workflow).toHaveLength(1);
});

test.each([{ host: 'b' }, { port: 9000 }, { useSSL: 'Always' as const }, { token: 'new-credential' }])(
  'a superseded batch cannot mark a new connection online',
  async (edit) => {
    const batch = deferred<Awaited<ReturnType<typeof checkMultipleServers>>>();
    jest.mocked(checkMultipleServers).mockReturnValueOnce(batch.wait);
    const pending = state().refreshServers();
    state().updateServer(id, edit);
    batch.finish([{ id, status: 'online', gpuName: 'Old GPU' }]);
    await pending;
    expect(first().status).toBe('offline');
    expect(first().gpuName).toBeUndefined();
    expect(scan).not.toHaveBeenCalled();
    await state().ensureModelsFresh(id);
    expect(first().models).toEqual([model('B')]);
  },
);

test('renaming and lost reachability keep cached data, but offline and checking captions hide hardware', async () => {
  state().updateServer(id, { name: 'Home workstation' });
  const renamed = first();
  expect(renamed.models).toBe(initial.models);
  expect(serverMenuCaption(renamed)).toBe('RTX 4060');
  await state().ensureModelsFresh(id);
  expect(scan).not.toHaveBeenCalled();
  check.mockResolvedValueOnce({ status: 'offline' });
  const refresh = state().refreshServer(id);
  expect(serverMenuCaption(first())).toBe('Checking…');
  await refresh;
  expect(first().gpuNames).toBe(initial.gpuNames);
  expect(first().models).toBe(initial.models);
  expect(serverMenuCaption(first())).toBe('Offline');
});
