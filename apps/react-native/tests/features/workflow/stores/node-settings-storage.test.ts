import AsyncStorage from '@react-native-async-storage/async-storage';
import { draftKey } from '@/features/workflow/stores/run-draft';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { readNodeSettings } from '@/features/workflow/stores/node-settings-storage';
import type { Workflow } from '@/features/workflow/types';
import { fakeWorkflow } from '../fixtures/node-display';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'generated' }));

const key = 'workflow-node-display';
const graph = fakeWorkflow();
const legacy = (displays: unknown, partial = false) =>
  JSON.stringify({ version: 0, state: { displays, ...(partial && { pinVersion: 1 }) } });
const file = (displays: unknown) => ({ version: 1, state: { displays } });
const tiny = { '2': graph[2], '13': graph[13] };
const wf = (id: string, data: Workflow) => ({ id, data, name: 'Same', serverId: 'studio' });

async function library(...records: ReturnType<typeof wf>[]) {
  const assets = records.map(({ id, data, name }) => ({ id: 'asset-' + id, data, name }));
  const bindings = records.map(({ id, serverId }) => ({ id, serverId, assetId: 'asset-' + id }));
  const raw = JSON.stringify({ version: 0, state: { assets, bindings } });
  await AsyncStorage.setItem('cp-workflows-v2', raw);
  await useWorkflowStore.persist.rehydrate();
  return raw;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  await library(wf('wf', graph));
});

test('1003 keeps the actual order, local output, loader and wired defaults, with no definition service', async () => {
  const pinnedIds = Object.keys(graph).reverse();
  await AsyncStorage.setItem(key, legacy({ wf: { pinnedIds, hidden: {}, bypassed: ['12', '5'] } }));
  expect(await readNodeSettings(key)).toEqual(
    file({
      wf: {
        pinnedIds: ['1', '4', '5', '6', '7', '9', '10', '12:1', '12:3', '12:7:1', '12:7:2'].reverse(),
        bypassed: ['12', '5'],
      },
    }),
  );
  expect(useWorkflowStore.getState().workflow[0].data).toEqual(graph);
});

test('explicit show wins over local defaults, but not a hidden ancestor, including nested bypassed groups', async () => {
  const saved = {
    pinnedIds: ['13', '12:7:1', '2', '12:3', '3', '4', '11', '12:7:2', 'unknown', '12:7', '13'],
    hidden: { '13': false, '12:7': true, '12:7:2': false, '2': false, '4': true, '11': false },
    bypassed: ['12:7'],
  };
  await AsyncStorage.setItem(key, legacy({ wf: saved }));
  expect((await readNodeSettings(key)).state.displays.wf).toEqual({
    pinnedIds: ['13', '2', '12:3', '11'],
    bypassed: ['12:7'],
  });
});

test('an absent settings key still freezes every pre-existing binding, even empty ones, without mutating local data', async () => {
  const stored = await library(wf('a', tiny), wf('b', graph));
  jest.mocked(AsyncStorage.setItem).mockClear();
  const expected = file({ a: { pinnedIds: [], bypassed: [] }, b: { pinnedIds: ['6', '10', '1'], bypassed: [] } });
  expect(await readNodeSettings(key)).toEqual(expected);
  expect(await readNodeSettings(key)).toEqual(expected);
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  expect(await AsyncStorage.getItem('cp-workflows-v2')).toBe(stored);
});

test('1007 converts the remaining records only, retains newer choices including empty and does not infer old imports', async () => {
  await library(wf('chosen', tiny), wf('none', graph), wf('pending', tiny), wf('explicit', graph), wf('recent', tiny));
  const chosen = { pinnedIds: ['13', '2'], bypassed: ['13'] };
  const none = { pinnedIds: [], bypassed: ['12:7'] };
  const orphan = { hidden: { '1': true, '6': true }, pinnedIds: ['1:7', '5', '6', '2'], bypassed: ['7'] };
  await AsyncStorage.setItem(
    key,
    legacy(
      {
        chosen,
        none,
        pending: { hidden: {}, bypassed: [] },
        explicit: { hidden: { '10': true }, bypassed: ['5'] },
        orphan,
      },
      true,
    ),
  );
  jest.mocked(AsyncStorage.setItem).mockClear();
  const expected = file({
    chosen,
    none,
    pending: { pinnedIds: [], bypassed: [] },
    explicit: { pinnedIds: ['6', '1'], bypassed: ['5'] },
    orphan: { pinnedIds: ['5', '2'], bypassed: ['7'] },
  });
  expect(await readNodeSettings(key)).toEqual(expected);
  expect(await readNodeSettings(key)).toEqual(expected);
  expect(JSON.parse((await AsyncStorage.getItem(key))!)).toEqual(expected);
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
});

test('draft preferences use only the exact saved work, never prune a live binding or inherit its bypass', async () => {
  const keyOf = (id: string) => draftKey('studio', 'wf', id);
  const shot = keyOf('shot');
  const other = keyOf('other');
  const lost = keyOf('removed');
  const differentOwner = draftKey('other', 'wf', 'shot');
  const none = keyOf('empty');
  const snapshot = { '1': graph[1], '6': graph[6], '12:3': graph['12:3'], '13': graph[13] };
  const work = { serverId: 'studio', workflowId: 'wf', metadata: { workflow: snapshot } };
  const media = JSON.stringify({
    version: 1,
    state: {
      assets: [
        { ...work, id: 'shot', serverId: 'other', metadata: { workflow: { '1': graph[1] } } },
        { ...work, id: 'shot', workflowId: 'other', metadata: { workflow: tiny } },
        { ...work, id: 'shot', metadata: { workflowKey: 'test' } },
        { ...work, id: 'other' },
        { ...work, id: 'empty' },
      ],
    },
  });
  await AsyncStorage.setItem('cp-media-v2', media);
  await AsyncStorage.setItem('cp-media-workflow:test', JSON.stringify(snapshot));
  await AsyncStorage.setItem(
    key,
    legacy({
      wf: { pinnedIds: ['12:3', '6', '5'], hidden: { '12': true }, bypassed: ['5', '12'] },
      [shot]: { hidden: { '6': true }, bypassed: ['1'] },
      [other]: { hidden: {}, pinnedIds: ['1', '5', '13'], bypassed: [] },
      [none]: { hidden: {}, pinnedIds: [], bypassed: [] },
      [differentOwner]: { hidden: {}, bypassed: [] },
      [lost]: { hidden: { '12': true }, pinnedIds: ['1', '12:3'], bypassed: ['6'] },
    }),
  );
  expect(await readNodeSettings(key)).toEqual(
    file({
      wf: { pinnedIds: ['6', '5'], bypassed: ['5', '12'] },
      [shot]: { pinnedIds: ['12:3'], bypassed: ['1'] },
      [other]: { pinnedIds: ['1'], bypassed: [] },
      [none]: { pinnedIds: [], bypassed: [] },
      [differentOwner]: { pinnedIds: ['1'], bypassed: [] },
      [lost]: { pinnedIds: ['1'], bypassed: ['6'] },
    }),
  );
  expect(await AsyncStorage.getItem('cp-media-v2')).toBe(media);
});

test('an unreadable index for an old draft stops the whole upgrade and the repair still sees the original', async () => {
  const draft = draftKey('studio', 'wf', 'shot');
  const raw = legacy({ [draft]: { pinnedIds: ['5'], hidden: {}, bypassed: ['6'] } });
  await AsyncStorage.setItem(key, raw);
  await AsyncStorage.setItem('cp-media-v2', JSON.stringify({ version: 2, state: { assets: [] } }));
  jest.mocked(AsyncStorage.setItem).mockClear();
  await expect(readNodeSettings(key)).rejects.toThrow('Unrecognized');
  expect(await AsyncStorage.getItem(key)).toBe(raw);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await AsyncStorage.setItem('cp-media-v2', JSON.stringify({ version: 1, state: { assets: [] } }));
  expect((await readNodeSettings(key)).state.displays[draft]).toEqual({ pinnedIds: ['5'], bypassed: ['6'] });
});

test('a fresh installation persists the current version even with no pins and never applies old rules on later starts', async () => {
  await library();
  expect(await readNodeSettings(key)).toEqual(file({}));
  await library(wf('fresh', tiny));
  jest.mocked(AsyncStorage.getItem).mockClear();
  jest.mocked(AsyncStorage.setItem).mockClear();
  expect(await readNodeSettings(key)).toEqual(file({}));
  expect(AsyncStorage.getItem).toHaveBeenCalledTimes(1);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
