import {
  draftKey,
  getRunDraft,
  restoreDraft,
  mountRunDraft,
  updateRunDraft,
} from '@/features/workflow/stores/run-draft';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useSeedModeStore } from '@/features/workflow/stores/seed-mode-store';
import { applyRandomSeeds } from '@/features/workflow/services/run-prompt';
import type { Workflow } from '@/features/workflow/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/services/node-schema', () => ({}));
jest.mock('@/utils/uuid', () => {
  let serial = 0;
  return { generateUUID: () => String(++serial) };
});

const source = (): Workflow => ({
  '2': { id: '2', class_type: 'CLIPTextEncode', inputs: { text: 'Winter' }, _meta: undefined },
  '50:7': { id: '50:7', class_type: 'KSampler', inputs: { seed: 78, steps: 24 }, _meta: undefined },
});
const updates = [{ nodeId: '2', inputKey: 'text', value: 'Summer' }];

test('edits and assistant batches stay on the exact copy, seeds start fixed and the original survives', () => {
  const store = useWorkflowStore.getState();
  const id = store.addWorkflow({ name: 'Studio', data: source(), addMethod: 'file', serverId: 's' });
  const before = useWorkflowStore.getState();
  const asset = { id: 'photo' };
  const original = source();
  const key = draftKey('s', id, asset.id);
  const unmount = mountRunDraft('s', id, asset, original, () => true)!;
  const first = getRunDraft('s', id, asset.id)!;
  expect(first).not.toBe(original);
  store.updateNodeInput(key, '50:7', 'steps', 30);
  expect(getRunDraft('s', id, asset.id)!['2']).toBe(first['2']);
  expect(updateRunDraft('s', id, asset.id, updates)).toBe(true);
  expect(getRunDraft('s', id, asset.id)!['2'].inputs.text).toBe('Summer');
  applyRandomSeeds(key, () => 500);
  expect(getRunDraft('s', id, asset.id)!['50:7'].inputs).toEqual({ seed: 78, steps: 30 });
  useSeedModeStore.getState().setRandom(key, '50:7', 'seed', true, false);
  applyRandomSeeds(key, () => 500);
  expect(getRunDraft('s', id, asset.id)!['50:7'].inputs.seed).toBe(500);
  unmount();
  expect(getRunDraft('s', id, asset.id)).toBeUndefined();
  expect(updateRunDraft('s', id, asset.id, updates)).toBe(false);
  const close = mountRunDraft('s', id, asset, original, () => true)!;
  expect(getRunDraft('s', id, asset.id)!['2'].inputs.text).toBe('Summer');
  close();
  expect(original).toEqual(source());
  expect(useWorkflowStore.getState()).toBe(before);
});
test('a stale item, binding or connection cannot edit or partially apply a batch', () => {
  const asset = { id: 'same' };
  let valid = true;
  const old = mountRunDraft('s', 'w', asset, source(), () => valid)!;
  const graph = getRunDraft('s', 'w', asset.id);
  expect(updateRunDraft('s', 'other', asset.id, updates)).toBe(false);
  expect(updateRunDraft('other', 'w', asset.id, updates)).toBe(false);
  expect(updateRunDraft('s', 'w', asset.id, [...updates, { nodeId: 'gone', inputKey: 'n', value: 1 }])).toBe(false);
  expect(getRunDraft('s', 'w', asset.id)).toBe(graph);
  valid = false;
  expect(getRunDraft('s', 'w', asset.id)).toBeUndefined();
  expect(updateRunDraft('s', 'w', asset.id, updates)).toBe(false);
  expect(mountRunDraft('s', 'w', asset, source(), () => false)).toBeUndefined();
  const next = mountRunDraft('s', 'w', { ...asset }, source(), () => true)!;
  old();
  expect(getRunDraft('s', 'w', asset.id)).toEqual(source());
  expect(getRunDraft('s', 'w', asset.id)).not.toBe(graph);
  expect(updateRunDraft('s', 'w', asset.id, updates, graph)).toBe(false);
  next();
});

test('an approval cannot replace a hand edit or skip a broken input in an otherwise valid batch', () => {
  const asset = { id: 'protected' };
  const stop = mountRunDraft('s', 'w', asset, source(), () => true)!;
  const initial = getRunDraft('s', 'w', asset.id)!;
  const steps = [{ nodeId: '50:7', inputKey: 'steps', value: 31 }];
  expect(updateRunDraft('s', 'w', asset.id, steps, initial)).toBe(true);
  expect(updateRunDraft('s', 'w', asset.id, [...updates, ...steps], initial)).toBe(false);
  expect(getRunDraft('s', 'w', asset.id)!['2'].inputs.text).toBe('Winter');
  expect(updateRunDraft('s', 'w', asset.id, updates, initial)).toBe(true);
  stop();
  const invalid = source();
  invalid['50:7'].inputs = undefined as never;
  const next = mountRunDraft('s', 'w', { ...asset }, invalid, () => true)!;
  expect(updateRunDraft('s', 'w', asset.id, [...updates, ...steps])).toBe(false);
  expect(getRunDraft('s', 'w', asset.id)!['2'].inputs.text).toBe('Winter');
  next();
});

test('restore only resets the exact live copy and invalidates proposals captured before it', () => {
  const asset = { id: 'restore-photo' };
  const id = 'restore-1';
  const key = draftKey('s', id, asset.id);
  const saved = source();
  const release = mountRunDraft('s', id, asset, saved, () => true)!;
  const before = getRunDraft('s', id, asset.id)!;
  expect(updateRunDraft('s', id, asset.id, updates, before)).toBe(true);
  const changed = getRunDraft('s', id, asset.id)!;
  expect(restoreDraft(key, before)).toBe(false);
  expect(restoreDraft(key, changed)).toBe(true);
  expect(getRunDraft('s', id, asset.id)).toEqual(saved);
  expect(updateRunDraft('s', id, asset.id, updates, before)).toBe(false);
  release();
  expect(restoreDraft(key, changed)).toBe(false);
  const close = mountRunDraft('s', id, asset, saved, () => true)!;
  expect(getRunDraft('s', id, asset.id)).toEqual(source());
  close();
});
