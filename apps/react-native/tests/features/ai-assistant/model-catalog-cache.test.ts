import AsyncStorage from '@react-native-async-storage/async-storage';

type Catalog = typeof import('@/features/ai-assistant/model-catalog');

// The catalogue keeps its refreshed copy in module state: load a fresh copy per test, as after a cold start.
// Only the catalogue is reloaded, so it shares this file's AsyncStorage (the stored data survives the "restart").
function freshCatalog(): Catalog {
  let mod!: Catalog;
  jest.isolateModules(() => {
    jest.doMock('@react-native-async-storage/async-storage', () => AsyncStorage);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    mod = require('@/features/ai-assistant/model-catalog');
  });
  return mod;
}

const STORED = { openai: { 'gpt-from-cache': { name: 'GPT From Cache', context: 123456 } } };
const ENDPOINT = 'https://nano-gpt.com/api/v1';

beforeEach(async () => {
  await AsyncStorage.clear();
});
afterEach(() => jest.restoreAllMocks());

test('after a restart the last refreshed catalogue replaces the bundled one', async () => {
  await AsyncStorage.setItem('model-catalog-cache', JSON.stringify(STORED));
  const catalog = freshCatalog();
  expect(catalog.getCatalogModels('openai').map((m) => m.id)).not.toContain('gpt-from-cache');

  await catalog.loadCachedCatalog();

  expect(catalog.getCatalogModels('openai')).toEqual([
    { id: 'gpt-from-cache', name: 'GPT From Cache', context: 123456 },
  ]);
  expect(catalog.contextWindowOf({ type: 'openai', modelName: 'gpt-from-cache' })).toBe(123456);
});

test("after a restart an OpenAI-compatible endpoint's listed models come back", async () => {
  const models = [{ id: 'z-ai/glm-5', name: 'GLM 5', context: 200000 }];
  await AsyncStorage.setItem('model-catalog-endpoints', JSON.stringify({ [ENDPOINT]: models }));
  const catalog = freshCatalog();

  await catalog.loadCachedCatalog();

  expect(catalog.getCatalogModels('openai-compatible', `${ENDPOINT}/`)).toEqual(models);
});

test('with nothing stored, or a broken cache, the bundled catalogue stays', async () => {
  const bundledCount = freshCatalog().getCatalogModels('openai').length;
  expect(bundledCount).toBeGreaterThan(0);

  const empty = freshCatalog();
  await empty.loadCachedCatalog();
  expect(empty.getCatalogModels('openai')).toHaveLength(bundledCount);

  await AsyncStorage.setItem('model-catalog-cache', '{not json');
  const broken = freshCatalog();
  await broken.loadCachedCatalog();
  expect(broken.getCatalogModels('openai')).toHaveLength(bundledCount);
});

test('it reads storage once; later calls share the same load', async () => {
  const catalog = freshCatalog();
  const getItem = jest.spyOn(AsyncStorage, 'getItem');
  getItem.mockClear(); // the storage mock is shared across tests

  await Promise.all([catalog.loadCachedCatalog(), catalog.loadCachedCatalog()]);
  await catalog.loadCachedCatalog();

  // Other modules read their own stores; the catalogue reads its two keys once each.
  const reads = getItem.mock.calls.map(([key]) => key).filter((key) => key.startsWith('model-catalog'));
  expect(reads).toEqual(['model-catalog-cache', 'model-catalog-endpoints']);
});

test('a refresh that lands before the stored copy is read is not overwritten by it', async () => {
  await AsyncStorage.setItem('model-catalog-cache', JSON.stringify(STORED));
  const catalog = freshCatalog();
  jest
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(
      new Response(JSON.stringify({ openai: { models: { 'gpt-fresh': { name: 'GPT Fresh', tool_call: true } } } })),
    );

  // Storage still holds the older copy, as if the refresh's own write hadn't landed yet.
  jest.spyOn(AsyncStorage, 'setItem').mockResolvedValueOnce(undefined); // once: the storage mock is shared

  await catalog.refreshCatalog();
  await catalog.loadCachedCatalog();

  expect(catalog.getCatalogModels('openai').map((m) => m.id)).toEqual(['gpt-fresh']);
});

test("refreshing one endpoint keeps the other endpoints' stored lists", async () => {
  const other = [{ id: 'other-model', name: 'Other' }];
  await AsyncStorage.setItem('model-catalog-endpoints', JSON.stringify({ 'https://other.example/v1': other }));
  const catalog = freshCatalog();
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: [{ id: 'm1' }] })));

  await catalog.refreshEndpointModels(ENDPOINT);

  const stored = JSON.parse((await AsyncStorage.getItem('model-catalog-endpoints'))!);
  expect(stored['https://other.example/v1']).toEqual(other);
  expect(stored[ENDPOINT]).toEqual([{ id: 'm1', name: 'm1' }]);
});
