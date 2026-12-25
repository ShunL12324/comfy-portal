import AsyncStorage from '@react-native-async-storage/async-storage';
import { createElement, useLayoutEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import {
  getNodeDisplay,
  startNodeSettings,
  useNodeDisplayStore,
  useNodeRead,
  useNodeSelection,
} from '@/features/workflow/stores/node-display-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { draftKey } from '@/features/workflow/stores/run-draft';
import type { Workflow } from '@/features/workflow/types';
import { fakeWorkflow } from '../fixtures/node-display';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'fresh' }));

const key = 'workflow-node-display';
const graph = fakeWorkflow();
const library = JSON.stringify({
  version: 0,
  state: {
    assets: [{ id: 'a', name: 'Sample', data: graph }],
    bindings: [{ id: 'wf', assetId: 'a', serverId: 'studio' }],
  },
});
const store = useNodeDisplayStore.getState;
const disk = () => AsyncStorage.getItem(key);
const saved = { pinnedIds: ['13', '6', '12:7:1'], hidden: { '12:7': true }, bypassed: ['12:7'] };
const old = JSON.stringify({ version: 0, state: { displays: { wf: saved } } });
const current = { pinnedIds: ['6'], bypassed: ['12:7'] };
let ui: ReactTestRenderer | undefined;
const publish = jest.fn<void, [ReturnType<typeof useNodeSelection>]>();
const result = () => publish.mock.calls.at(-1)![0];
function Selection({ id, workflow, originalId }: { id: string; workflow: Workflow; originalId?: string }) {
  const value = useNodeSelection(id, workflow, originalId);
  useLayoutEffect(() => publish(value), [value]);
  return null;
}
function visit(id = 'wf', workflow = graph, originalId?: string) {
  const element = createElement(Selection, { id, workflow, originalId });
  act(() => {
    if (ui) ui.update(element);
    else ui = create(element);
  });
  return result();
}
function close() {
  act(() => {
    ui?.unmount();
  });
  ui = undefined;
}
beforeEach(async () => {
  await AsyncStorage.clear();
  useNodeRead.setState('reading');
  useNodeDisplayStore.setState({ displays: {} });
  await AsyncStorage.setItem('cp-workflows-v2', library);
  await AsyncStorage.setItem(key, old);
  await useWorkflowStore.persist.rehydrate();
  jest.mocked(AsyncStorage.setItem).mockClear();
});
afterEach(close);

test('no store ever receives the legacy data or uncommitted pins, including with overlapping starts and edits', async () => {
  let entered!: () => void;
  let finish!: () => void;
  const writing = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const pending = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const write = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(async (...args) => {
    entered();
    await pending;
    await write(...args);
  });
  const published = jest.fn();
  const stop = useNodeDisplayStore.subscribe((state) => published(state.displays));
  const startup = startNodeSettings();
  await writing;
  expect(startNodeSettings()).toBe(startup);
  expect(useNodeRead.getState()).toBe('reading');
  store().togglePin('wf', '1', []);
  store().setBypassed('wf', '12', true);
  expect(store().displays).toEqual({});
  expect(published).not.toHaveBeenCalled();
  expect(await disk()).toBe(old);
  finish();
  await startup;
  stop();
  expect(useNodeRead.getState()).toBe('ready');
  expect(published.mock.calls).toEqual([[{ wf: current }]]);
  expect(JSON.parse((await disk())!)).toEqual({ version: 1, state: { displays: { wf: current } } });
  await startNodeSettings();
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
});

test('a delayed library cannot become an empty migration and a read failure can be retried', async () => {
  let fail!: (reason: Error) => void;
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(
    new Promise<string>((_, reject) => {
      fail = reject;
    }),
  );
  const loading = useWorkflowStore.persist.rehydrate();
  const startup = startNodeSettings();
  await Promise.resolve();
  expect(store().displays).toEqual({});
  store().setBypassed('wf', '1', true);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  fail(new Error('unavailable'));
  await loading;
  await startup;
  expect(useNodeRead.getState()).toBe('failed');
  expect(await disk()).toBe(old);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await startNodeSettings();
  expect(useNodeRead.getState()).toBe('ready');
  expect(store().displays).toEqual({ wf: current });
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
});

test('a delayed settings read never overwrites existing choices, then a retry recovers the original', async () => {
  let fail!: (reason: Error) => void;
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(
    new Promise<string>((_, reject) => {
      fail = reject;
    }),
  );
  const startup = startNodeSettings();
  await Promise.resolve();
  store().togglePin('wf', '1', []);
  fail(new Error('disk read'));
  await startup;
  expect(useNodeRead.getState()).toBe('failed');
  store().setBypassed('wf', '1', true);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(await disk()).toBe(old);
  await startNodeSettings();
  expect(getNodeDisplay('wf')).toEqual(current);
});

test.each([
  '{bad',
  JSON.stringify({ version: 2, state: { displays: {} } }),
  JSON.stringify({ version: 0, state: { pinVersion: 2, displays: { wf: saved } } }),
  JSON.stringify({ version: 0, state: { displays: { wf: { hidden: null, bypassed: [] } } } }),
  JSON.stringify({ version: 1, state: { displays: { wf: saved } } }),
  JSON.stringify({ version: 1, state: { displays: { wf: { pinnedIds: 'x', bypassed: [] } } } }),
])('corrupt or unknown storage remains on disk without exposing it to the app (%#)', async (raw) => {
  await AsyncStorage.setItem(key, raw);
  jest.mocked(AsyncStorage.setItem).mockClear();
  await startNodeSettings();
  expect(useNodeRead.getState()).toBe('failed');
  store().togglePin('wf', '5', []);
  expect(store().displays).toEqual({});
  expect(await disk()).toBe(raw);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

test('a saved result inherits pins but cannot prune, enable or write its binding on view', async () => {
  const draft = draftKey('studio', 'wf', 'image');
  await startNodeSettings();
  jest.mocked(AsyncStorage.setItem).mockClear();
  const snapshot = { '1': graph[1], '6': graph[6], '12:3': graph['12:3'] };
  expect(visit(draft, snapshot, 'wf').pins).toEqual(['6']);
  expect(result().display.bypassed).toEqual([]);
  expect(visit('wf', { '2': graph[2] }).pins).toEqual([]);
  expect(visit('fresh', { '2': graph[2], '13': graph[13] }).pins).toEqual(['2', '13']);
  expect(visit(draft, snapshot, 'wf').pins).toEqual(['6']);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  act(() => store().togglePin(draft, '1', result().pins));
  act(() => store().setBypassed(draft, '6', true));
  expect(getNodeDisplay(draft)).toEqual({ pinnedIds: ['1', '6'], bypassed: ['6'] });
  expect(getNodeDisplay('wf')).toEqual(current);
  expect(visit().pins).toEqual(['6']);
});

test('quick edits preserve an intentional empty choice, bypass Undo identity and version across restarts', async () => {
  await startNodeSettings();
  const { pins } = visit();
  const bypassed = getNodeDisplay('wf').bypassed;
  act(() => {
    store().togglePin('wf', '12:2', pins);
    store().togglePin('wf', '6', pins);
    store().togglePin('wf', '12:2', pins);
  });
  expect(result().pins).toEqual([]);
  expect(getNodeDisplay('wf').bypassed).toBe(bypassed);
  expect(pins).toEqual(['6']);
  close();
  expect(JSON.parse((await disk())!)).toEqual({
    version: 1,
    state: { displays: { wf: { pinnedIds: [], bypassed: ['12:7'] } } },
  });
  jest.mocked(AsyncStorage.setItem).mockClear();
  await useNodeDisplayStore.persist.rehydrate();
  expect(visit().pins).toEqual([]);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});
