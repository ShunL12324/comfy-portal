import AsyncStorage from '@react-native-async-storage/async-storage';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { Workflow } from '@/features/workflow/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => 'asset-' + ++next };
});

const graph = (): Workflow => ({
  '1': { id: '1', class_type: 'KSampler', inputs: { seed: 42 }, _meta: undefined },
});
beforeEach(async () => {
  await useWorkflowStore.persist.rehydrate();
  useWorkflowStore.setState({ assets: [], bindings: [], workflow: [] });
});

test('removing a connection preserves its reusable workflow and independent imported copy', async () => {
  const input = graph();
  const id = useWorkflowStore.getState().addWorkflow({
    serverId: 'a',
    name: 'Portrait',
    data: input,
    addMethod: 'server-sync',
    thumbnail: 'file:///workflow-thumbnails-v2/retained.png',
  });
  input['1'].inputs.seed = 999;
  const assetId = useWorkflowStore.getState().bindings[0].assetId;
  const { name, data, thumbnail } = useWorkflowStore.getState().assets[0];
  const [copy] = await useWorkflowStore
    .getState()
    .saveImports([{ serverId: 'b', name, data, thumbnail, addMethod: 'file' }]);
  useWorkflowStore.getState().updateNodeInput(copy, '1', 'seed', 7);
  expect(useWorkflowStore.getState().workflow.find((w) => w.id === id)?.data['1'].inputs.seed).toBe(42);
  useWorkflowStore.getState().detachServer('a');
  expect(useWorkflowStore.getState().workflow.map((w) => w.serverId)).toEqual(['b']);
  expect(useWorkflowStore.getState().assets.find((a) => a.id === assetId)?.thumbnail).toBe(
    'file:///workflow-thumbnails-v2/retained.png',
  );
  expect(useWorkflowStore.getState().workflow[0].data['1'].inputs.seed).toBe(7);
});

test('duplicate imports receive distinct names and survive a persistence round trip', async () => {
  const state = useWorkflowStore.getState();
  state.addWorkflow({ serverId: 'a', name: 'Portrait', data: graph(), addMethod: 'file' });
  const { name, data } = useWorkflowStore.getState().assets[0];
  const draft = { name, data, serverId: 'a', addMethod: 'file' as const };
  await state.saveImports([draft, draft]);
  state.updateUsage(useWorkflowStore.getState().bindings[0].id);
  const stored = await AsyncStorage.getItem('cp-workflows-v2');
  expect(stored).toBeTruthy();
  const saved = JSON.parse(stored!);
  expect(saved.state.workflow).toBeUndefined();
  expect(saved.state.assets).toHaveLength(3);
  useWorkflowStore.setState({ assets: [], bindings: [], workflow: [] });
  await AsyncStorage.setItem('cp-workflows-v2', stored!);
  await useWorkflowStore.persist.rehydrate();
  const records = useWorkflowStore.getState().workflow;
  expect(new Set(records.map((r) => r.name)).size).toBe(3);
  expect(records[0].createdAt).toBeInstanceOf(Date);
  expect(records[0].lastUsed).toBeInstanceOf(Date);
});

test('unchanged node initialization neither publishes state nor persists a workflow', () => {
  const id = useWorkflowStore
    .getState()
    .addWorkflow({ serverId: 'a', name: 'No-op', data: graph(), addMethod: 'file' });
  const before = useWorkflowStore.getState();
  const listener = jest.fn();
  const unsubscribe = useWorkflowStore.subscribe(listener);
  const writes = jest.mocked(AsyncStorage.setItem).mock.calls.length;
  before.updateNodeInput(id, '1', 'seed', 42);
  expect(useWorkflowStore.getState()).toBe(before);
  expect(listener).not.toHaveBeenCalled();
  expect(jest.mocked(AsyncStorage.setItem).mock.calls.length).toBe(writes);
  unsubscribe();
});

test('editing a node preserves other node references and owns the incoming value', () => {
  const data = graph();
  data['2'] = { id: '2', class_type: 'CLIPTextEncode', inputs: { text: 'sample' }, _meta: undefined };
  const id = useWorkflowStore.getState().addWorkflow({ serverId: 'a', name: 'Edit', data, addMethod: 'file' });
  const before = useWorkflowStore.getState().workflow[0].data;
  const incoming = ['2', 0];
  useWorkflowStore.getState().updateNodeInput(id, '1', 'model', incoming);
  const after = useWorkflowStore.getState().workflow[0].data;
  expect(after).not.toBe(before);
  expect(after['1']).not.toBe(before['1']);
  expect(after['2']).toBe(before['2']);
  expect(before['1'].inputs.model).toBeUndefined();
  incoming[0] = 'changed';
  expect(after['1'].inputs.model).toEqual(['2', 0]);
});

test('deleting from history removes the asset and its server lists, and keeps a synced copy hidden', () => {
  const state = useWorkflowStore.getState();
  state.addWorkflow({ serverId: 'a', name: 'Kept', data: graph(), addMethod: 'file' });
  state.addWorkflow({
    serverId: 'b',
    name: 'Synced',
    data: graph(),
    addMethod: 'server-sync',
    serverSync: { filename: 'synced.json' } as never,
  });
  const synced = useWorkflowStore.getState().assets.find((asset) => asset.name === 'Synced')!;
  useWorkflowStore.getState().removeAsset(synced.id);
  const after = useWorkflowStore.getState();
  expect(after.assets.map((asset) => asset.name)).toEqual(['Kept']);
  expect(after.workflow.map((record) => record.name)).toEqual(['Kept']);
  expect(after.bindings.every((binding) => binding.assetId !== synced.id)).toBe(true);
});

test('a failed multi-select write rolls back only this batch, retaining concurrent library edits', async () => {
  const store = useWorkflowStore.getState();
  const id = store.addWorkflow({ serverId: 'a', name: 'Keep', data: graph(), addMethod: 'file' });
  const draft = { serverId: 'a', name: 'Portrait', data: graph(), addMethod: 'file' as const };
  let fail!: (reason: Error) => void;
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
  );
  const pending = store.saveImports([draft, draft]);
  store.updateWorkflow(id, { name: 'New name' });
  fail(new Error('disk'));
  await expect(pending).rejects.toThrow('disk');
  expect(useWorkflowStore.getState().workflow.map((w) => w.name)).toEqual(['New name']);
  await store.saveImports([draft, draft]);
  await useWorkflowStore.persist.rehydrate();
  expect(useWorkflowStore.getState().workflow.map((w) => w.name)).toEqual(['New name', 'Portrait', 'Portrait copy']);
});
