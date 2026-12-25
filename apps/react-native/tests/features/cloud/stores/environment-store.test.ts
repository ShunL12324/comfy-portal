import { pauseEnvironmentWrite } from '../../../support/environment-write';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  retryEnvironmentRead,
  useEnvironmentRead,
  useEnvironmentStore,
} from '@/features/cloud/stores/environment-store';

jest.mock('@/utils/uuid', () => {
  let sequence = 0;
  return { generateUUID: () => `env-${++sequence}` };
});

const store = useEnvironmentStore.getState;
const original = {
  name: 'Studio',
  description: 'Portrait',
  extensions: ['https://github.com/example/portrait'],
  models: [{ url: 'https://example.com/base.safetensors', type: 'checkpoints' }],
  workflows: [
    { name: 'Portrait', data: { '1': { id: '1', class_type: 'Example', _meta: undefined, inputs: { seed: 12 } } } },
  ],
  ollamaModels: ['local-model'],
};
beforeEach(async () => {
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({ environments: [] });
});

test('duplicate creates a validated, independent environment with a unique editable name', async () => {
  const first = await store().addEnvironment(original);
  const second = (await store().duplicateEnvironment(first, { description: 'Reused' }))!;
  const third = (await store().duplicateEnvironment(first, { name: 'Studio' }))!;
  expect(second).not.toBe(first);
  const source = store().getEnvironment(first)!;
  const copy = store().getEnvironment(second)!;
  expect(copy).toMatchObject({ ...original, name: 'Studio copy', description: 'Reused' });
  expect(store().getEnvironment(third)?.name).toBe('Studio copy 2');
  expect(copy.models[0]).not.toBe(source.models[0]);
  expect(copy.workflows[0].data['1'].inputs).not.toBe(source.workflows[0].data['1'].inputs);
  await store().updateEnvironment(second, { models: [], extensions: [], workflows: [] });
  expect(store().getEnvironment(first)).toBe(source);
  await store().removeEnvironment(second);
  expect(store().getEnvironment(first)).toEqual(source);
  expect(await store().duplicateEnvironment(second)).toBeNull();
});

test('renames and size updates keep all other resources intact, and invalid edits leave the list untouched', async () => {
  const id = await store().addEnvironment(original);
  const before = store().getEnvironment(id)!;
  await store().updateEnvironment(id, { name: '  New name  ' });
  const after = store().getEnvironment(id)!;
  expect(after.name).toBe('New name');
  expect(after.models).toBe(before.models);
  await store().updateEnvironment(id, { models: [{ ...before.models[0], sizeBytes: 42 }] });
  const updated = store().getEnvironment(id)!;
  expect(updated.workflows).toBe(before.workflows);
  expect(updated.extensions).toBe(before.extensions);
  expect(updated.ollamaModels).toBe(before.ollamaModels);
  await expect(store().updateEnvironment(id, { name: ' ', workflows: [] })).rejects.toThrow();
  await expect(
    store().updateEnvironment(id, { models: [{ ...before.models[0], type: '../folder' }] }),
  ).rejects.toThrow();
  expect(store().getEnvironment(id)).toBe(updated);
});

test('older credentials remain readable locally and each entry can be removed without re-saving the other links', async () => {
  const id = await store().addEnvironment(original);
  const first = { type: 'vae', url: 'https://example.com/a.sft?token=one' };
  const second = { type: 'vae', url: 'https://example.com/b.sft?token=two' };
  const legacy = {
    ...store().getEnvironment(id)!,
    models: [first, second, ...original.models],
    extensions: ['https://github.com/o/r?token=three'],
  };
  useEnvironmentStore.setState({ environments: [legacy] });
  await expect(store().duplicateEnvironment(id)).rejects.toThrow(/Remove credentials/);
  expect(store().getEnvironment(id)).toBe(legacy);
  expect(await store().removeResource(id, first)).toEqual(expect.any(Function));
  store().cacheModelSize(id, original.models[0], 42);
  const updated = store().getEnvironment(id)!;
  expect(updated.models[0]).toBe(second);
  expect(updated.models[1].sizeBytes).toBe(42);
  expect(await store().removeResource(id, original.models[0])).toBe(false);
  expect(await store().removeResource(id, second)).toEqual(expect.any(Function));
  expect(await store().removeResource(id, legacy.extensions[0])).toEqual(expect.any(Function));
  expect(await store().duplicateEnvironment(id)).toBeTruthy();
});

test('stale size reads cannot replace a newer value or recreate a removed item', async () => {
  const id = await store().addEnvironment(original);
  const record = store().getEnvironment(id)!.models[0];
  store().cacheModelSize(id, record, 42);
  const saved = store().getEnvironment(id)!;
  store().cacheModelSize(id, record, 21);
  expect(store().getEnvironment(id)).toBe(saved);
  expect(saved.models[0].sizeBytes).toBe(42);
  await store().removeResource(id, saved.models[0]);
  const after = store().getEnvironment(id)!;
  store().cacheModelSize(id, record, 10);
  expect(store().getEnvironment(id)).toBe(after);
  expect(after.models).toEqual([]);
});

test('a size read follows the exact row through a reorder and cannot attach to a replacement with the same URL', async () => {
  const first = { ...original.models[0], filename: 'first.sft' };
  const second = { ...original.models[0], filename: 'second.sft' };
  const id = await store().addEnvironment({ ...original, models: [first, second] });
  const [a, b] = store().getEnvironment(id)!.models;
  await store().updateEnvironment(id, { models: [b, a] });
  store().cacheModelSize(id, b, 47);
  const updated = store().getEnvironment(id)!;
  expect(updated.models[0]).toMatchObject({ filename: 'second.sft', sizeBytes: 47 });
  expect(updated.models[1]).toBe(a);
  expect(updated.models[1].sizeBytes).toBeUndefined();
  await store().updateEnvironment(id, { models: [updated.models[0], { ...a }] });
  const replaced = store().getEnvironment(id)!;
  expect(replaced.models[1]).not.toBe(a);
  store().cacheModelSize(id, a, 99);
  expect(store().getEnvironment(id)).toBe(replaced);
  expect(replaced.models[1].sizeBytes).toBeUndefined();
  expect(await store().removeResource(id, a)).toBe(false);
});

test.each(['unavailable', 'invalid JSON', 'invalid data', 'missing state', 'new version'])(
  '%s read cannot overwrite the library and can be retried once',
  async (failure) => {
    const id = await store().addEnvironment(original);
    const persisted = JSON.stringify(store().getEnvironment(id));
    const before = await AsyncStorage.getItem('cp-environments-v2');
    const read = jest.mocked(AsyncStorage.getItem);
    const write = jest.mocked(AsyncStorage.setItem);
    if (failure === 'unavailable') read.mockRejectedValueOnce(new Error('offline'));
    else if (failure === 'missing state') read.mockResolvedValueOnce('{}');
    else if (failure === 'new version')
      read.mockResolvedValueOnce(JSON.stringify({ version: 42, state: { environments: [] } }));
    else
      read.mockResolvedValueOnce(failure === 'invalid JSON' ? '{' : JSON.stringify({ state: { environments: [{}] } }));
    jest.clearAllMocks();
    await useEnvironmentStore.persist.rehydrate();
    expect(useEnvironmentRead.getState()).toBe('failed');
    await expect(store().addEnvironment(original)).rejects.toThrow(/retry/);
    await expect(store().removeEnvironment(id)).rejects.toThrow(/retry/);
    expect(await store().removeResource(id, store().getEnvironment(id)!.models[0])).toBe(false);
    useEnvironmentStore.setState({ environments: [] });
    expect(write).not.toHaveBeenCalled();
    await Promise.all([retryEnvironmentRead(), retryEnvironmentRead()]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(useEnvironmentRead.getState()).toBe('ready');
    expect(JSON.stringify(store().getEnvironment(id))).toBe(persisted);
    expect(write).not.toHaveBeenCalled();
    expect(await AsyncStorage.getItem('cp-environments-v2')).toEqual(before);
  },
);

test('Undo restores the exact resource and order once, preserving unrelated Agent edits, without overwriting newer work', async () => {
  const id = await store().addEnvironment({
    ...original,
    models: [original.models[0], { ...original.models[0], filename: 'second.sft' }],
  });
  const models = store().getEnvironment(id)!.models;
  const undo = await store().removeResource(id, models[0]);
  await store().updateEnvironment(id, { name: 'Renamed' });
  expect(undo && (await undo())).toBe(true);
  expect(store().getEnvironment(id)!.models).toBe(models);
  expect(store().getEnvironment(id)!.name).toBe('Renamed');
  expect(undo && (await undo())).toBe(false);
  const stale = await store().removeResource(id, models[1]);
  await store().updateEnvironment(id, { models: [{ ...models[0], filename: 'replacement.sft' }] });
  const revised = store().getEnvironment(id);
  expect(stale && (await stale())).toBe(false);
  expect(store().getEnvironment(id)).toBe(revised);
  const removed = await store().removeResource(id, revised!.workflows[0]);
  await store().removeEnvironment(id);
  expect(removed && (await removed())).toBe(false);
  expect(store().getEnvironment(id)).toBeUndefined();
});

test('rejects overlapping edits, restores the saved record on failure, and commits one retry across restart', async () => {
  const id = await store().addEnvironment(original);
  const before = await AsyncStorage.getItem('cp-environments-v2');
  const previous = store().getEnvironment(id)!;
  const disk = pauseEnvironmentWrite();
  const saving = store().updateEnvironment(id, { name: 'New' });
  expect(await disk.started).toBe('cp-environments-v2');
  await expect(store().removeEnvironment(id)).rejects.toThrow(/still saving/);
  expect(await AsyncStorage.getItem('cp-environments-v2')).toEqual(before);
  disk.reject();
  await expect(saving).rejects.toThrow(/Try again/);
  expect(store().getEnvironment(id)).toBe(previous);
  expect(await AsyncStorage.getItem('cp-environments-v2')).toEqual(before);
  await store().updateEnvironment(id, { name: 'New' });
  await useEnvironmentStore.persist.rehydrate();
  expect(store().environments.map(({ id, name }) => ({ id, name }))).toEqual([{ id, name: 'New' }]);
});

test('rolls back a backend that wrote the new snapshot and then rejected it', async () => {
  const id = await store().addEnvironment(original);
  const before = await AsyncStorage.getItem('cp-environments-v2');
  const write = jest.mocked(AsyncStorage.setItem);
  const persist = write.getMockImplementation()!;
  write.mockImplementationOnce(async (key, value) => {
    await persist(key, value);
    throw new Error('fake-private-disk-error');
  });
  await expect(store().removeEnvironment(id)).rejects.toThrow(/Try again/);
  expect(await AsyncStorage.getItem('cp-environments-v2')).toBe(before);
  await useEnvironmentStore.persist.rehydrate();
  expect(store().getEnvironment(id)?.name).toBe('Studio');
});

test('a slow optional size write cannot overwrite a later rename, and the next size follows the original row', async () => {
  const id = await store().addEnvironment({
    ...original,
    models: [...original.models, { ...original.models[0], filename: 'next.sft' }],
  });
  const [a, b] = store().getEnvironment(id)!.models;
  const cache = pauseEnvironmentWrite();
  store().cacheModelSize(id, a, 11);
  expect(await cache.started).toBe('cp-environments-v2');
  const saving = store().updateEnvironment(id, { name: 'Winter' });
  store().cacheModelSize(id, b, 22);
  cache.finish();
  await saving;
  expect(
    store()
      .getEnvironment(id)
      ?.models.map(({ sizeBytes }) => sizeBytes),
  ).toEqual([11, 22]);
  await store().updateEnvironment(id, { description: 'Day' });
  await useEnvironmentStore.persist.rehydrate();
  expect(store().getEnvironment(id)).toMatchObject({
    name: 'Winter',
    description: 'Day',
    models: [{ sizeBytes: 11 }, { sizeBytes: 22 }],
  });
});

test('late measurements during replacement do not modify the new row or accidentally recreate one', async () => {
  const id = await store().addEnvironment(original);
  const model = store().getEnvironment(id)!.models[0];
  const disk = pauseEnvironmentWrite();
  const saving = store().updateEnvironment(id, { models: [{ ...model, filename: 'new.sft' }] });
  await disk.started;
  store().cacheModelSize(id, model, 99);
  disk.finish();
  await saving;
  expect(store().getEnvironment(id)?.models[0].sizeBytes).toBeUndefined();
  await store().removeEnvironment(id);
  await expect(store().updateEnvironment(id, { name: 'Missing' })).rejects.toThrow(/deleted/);
  await expect(store().removeEnvironment(id)).rejects.toThrow(/deleted/);
});

test('an unverified marker cannot turn an existing local environment into a locked example', async () => {
  const id = await store().addEnvironment(original);
  const unknown = { ...store().getEnvironment(id)!, exampleId: 'example-unknown' };
  useEnvironmentStore.setState({ environments: [unknown], seededExamples: ['example-known'] });
  await useEnvironmentStore.persist.rehydrate();
  expect(store().getEnvironment(id)?.exampleId).toBeUndefined();
  await store().updateEnvironment(id, { name: 'Still editable' });
  expect(store().getEnvironment(id)?.name).toBe('Still editable');
});

test('favorites are local to a single saved identity, roll back on failure and survive a restart', async () => {
  const id = await store().addEnvironment(original);
  const second = await store().addEnvironment(original);
  const source = store().getEnvironment(id)!;
  await store().setFavorite(source, true);
  await store().duplicateEnvironment(id);
  await useEnvironmentStore.persist.rehydrate();
  expect(store().favorites).toEqual([id]);
  expect(store().favorites).not.toContain(second);
  await expect(store().setFavorite(source, false)).rejects.toThrow(/changed/);
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('private failure'));
  await expect(store().setFavorite(store().getEnvironment(id)!, false)).rejects.toThrow(/save/);
  expect(store().favorites).toEqual([id]);
  await store().removeEnvironment(id);
  expect(store().favorites).toEqual([]);
  await useEnvironmentStore.persist.rehydrate();
  expect(store().favorites).toEqual([]);
});
