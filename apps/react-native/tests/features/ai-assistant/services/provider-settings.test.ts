import AsyncStorage from '@react-native-async-storage/async-storage';
import { generateText } from 'ai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createAzure } from '@ai-sdk/azure';
import { createLanguageModel } from '@/features/ai-assistant/model';
import { refreshEndpointModels } from '@/features/ai-assistant/model-catalog';
import { endpointBase, providerKey } from '@/features/ai-assistant/provider-endpoint';
import {
  changedProvider,
  saveProviderDraft,
  stageProviderKey,
} from '@/features/ai-assistant/services/provider-settings';
import { savedProviderKey, useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import type { AIProvider } from '@/features/ai-assistant/types';
import { checkKey, storeKey, testKey } from '@/features/keys/services/keys';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { keychain } from '@/services/secure-store';
import { loadSecrets, peekSecret, resetVaultMemory, secretItemName } from '@/services/secrets/vault';
import { failures, items } from '../../../support/fake-keychain';
import { resetKeys, seedKeys } from '../../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn(), error: jest.fn(), success: jest.fn() } }));
jest.mock('ai', () => ({ ...jest.requireActual('ai'), generateText: jest.fn(async () => ({})) }));
jest.mock('@ai-sdk/openai-compatible', () => ({
  ...jest.requireActual('@ai-sdk/openai-compatible'),
  createOpenAICompatible: jest.fn(() => ({ languageModel: () => 'mock' })),
}));
jest.mock('@ai-sdk/azure', () => ({ createAzure: jest.fn(() => ({ languageModel: () => 'mock' })) }));

const A: AIProvider = {
  type: 'openai-compatible',
  id: 'saved',
  name: 'Local',
  modelName: 'example',
  temperature: 0.7,
  endpointUrl: 'https://a.test/v1',
};
const B = { ...A, id: 'draft', endpointUrl: 'https://b.test/v1' };
const first = 'fake-previous-1234';
const second = 'fake-draft-5678';
const state = useAIAssistantStore.getState;

beforeEach(async () => {
  jest.clearAllMocks();
  resetKeys();
  useAIAssistantStore.setState({ provider: A, endpointKeys: {} });
  await seedKeys({ 'ai.openai-compatible': first });
  jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{"data":[]}'));
});
afterEach(() => jest.restoreAllMocks());

function latestCall(expected: AIProvider, expectedKey: string, factory = createOpenAICompatible as jest.Mock) {
  const args = factory.mock.calls.at(-1)?.[0];
  expect(args?.baseURL).toBe(expected.endpointUrl);
  expect(args?.apiKey === expectedKey).toBe(true);
}

function noSecrets(...data: unknown[]) {
  const serialized = JSON.stringify([state(), useKeyIndexStore.getState().entries, ...data]);
  expect([first, second].some((key) => serialized.includes(key))).toBe(false);
}

test('switching address leaves the old account alone during list, test and cancellation', async () => {
  await refreshEndpointModels(B.endpointUrl);
  const [url, init] = (globalThis.fetch as jest.Mock).mock.calls.at(-1)!;
  expect(url).toBe(B.endpointUrl + '/models');
  expect(init.headers).toBeUndefined();
  expect((await testKey('ai.openai-compatible', { ai: B })).state).toBe('untested');
  expect(createOpenAICompatible).not.toHaveBeenCalled();
  const { pending } = await stageProviderKey(B, second);
  latestCall(B, second);
  await pending!.list();
  const [address, options] = (globalThis.fetch as jest.Mock).mock.calls.at(-1)!;
  expect(address).toBe(B.endpointUrl + '/models');
  expect(options.headers.Authorization === 'Bearer ' + second).toBe(true);
  await pending!.test('example');
  latestCall(B, second);
  expect(state().provider).toBe(A);
  expect(savedProviderKey(B)).toBeUndefined();
  expect(peekSecret(pending!.entry.id)).toBeUndefined();
  createLanguageModel(state().provider!);
  latestCall(A, first);
  noSecrets(pending);
  await expect(saveProviderDraft(A, pending)).rejects.toThrow('Add a key for this endpoint.');
  expect(state().provider).toBe(A);
});

test.each(['write', 'keep', 'read'] as const)(
  'keychain %s failure keeps A usable, retry publishes B without retargeting delayed calls for A',
  async (failure) => {
    const delayed = state().provider!;
    const { pending } = await stageProviderKey(B, second);
    failures[failure] = true;
    await expect(saveProviderDraft(B, pending)).rejects.toThrow();
    expect(state().provider).toBe(A);
    expect(savedProviderKey(B)).toBeUndefined();
    createLanguageModel(A);
    latestCall(A, first);
    failures[failure] = false;
    await saveProviderDraft(B, pending);
    const saved = state().provider!;
    expect(saved.endpointUrl).toBe(B.endpointUrl);
    expect(saved.apiKey).toBeUndefined();
    createLanguageModel(saved);
    latestCall(B, second);
    createLanguageModel(delayed);
    latestCall(A, first);
    await refreshEndpointModels(B.endpointUrl + '/');
    expect((globalThis.fetch as jest.Mock).mock.calls.at(-1)?.[1].headers.Authorization === 'Bearer ' + second).toBe(
      true,
    );
    await saveProviderDraft(A);
    createLanguageModel(state().provider!);
    latestCall(A, first);
    noSecrets(pending);
  },
);

test('cleared draft never fills a URL or model from the saved configuration', async () => {
  await checkKey('ai.openai-compatible', second, { ai: { modelName: 'test', endpointUrl: '' } });
  await checkKey('ai.openai-compatible', second, { ai: { modelName: '', endpointUrl: B.endpointUrl } });
  await expect(refreshEndpointModels('')).rejects.toThrow();
  expect(createOpenAICompatible).not.toHaveBeenCalled();
  expect(globalThis.fetch).not.toHaveBeenCalled();
  expect(changedProvider({ ...A, endpointUrl: '' }, A)).toBe(true);
  expect(changedProvider(A, A)).toBe(false);
});

test('unknown legacy owner stays unbound, and protocol, path, port, or provider changes do not inherit a key', async () => {
  for (const endpointUrl of ['http://a.test/v1', 'https://a.test/v2', 'https://a.test:8443/v1']) {
    expect(savedProviderKey({ ...A, endpointUrl })).toBeUndefined();
  }
  expect(savedProviderKey({ ...A, endpointUrl: 'HTTPS://A.TEST:443/v1/' })).toBe('ai.openai-compatible');
  expect(providerKey(A, { provider: null, endpointKeys: {} })).toBeUndefined();
  expect(savedProviderKey({ ...A, type: 'azure' })).toBeUndefined();
  useAIAssistantStore.setState({ provider: null });
  await refreshEndpointModels(A.endpointUrl!);
  expect((globalThis.fetch as jest.Mock).mock.calls.at(-1)?.[1].headers).toBeUndefined();
  const azure = { ...B, type: 'azure' as const };
  const { pending } = await stageProviderKey(azure, second);
  await saveProviderDraft(azure, pending);
  createLanguageModel(state().provider!);
  latestCall(azure, second, createAzure as jest.Mock);
  expect(peekSecret('ai.openai-compatible') === first).toBe(true);
  noSecrets(pending);
});

test('invalid URLs cannot receive keys or be used as model cache keys', async () => {
  for (const url of [
    'file:///tmp/stuff',
    'https://x:y@example.test/v1',
    'https://example.test/v1?token=private',
    'https://a.test/#h',
    'not a URL',
  ]) {
    expect(endpointBase(url)).toBeUndefined();
    await expect(refreshEndpointModels(url)).rejects.toThrow();
  }
  expect(globalThis.fetch).not.toHaveBeenCalled();
});

test('a late test result cannot change the replacement key', async () => {
  let finish!: () => void;
  (generateText as jest.Mock).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const test = testKey('ai.openai-compatible', { ai: A });
  await storeKey('ai.openai-compatible', second);
  finish();
  expect((await test).state).toBe('untested');
  expect(useKeyIndexStore.getState().entries['ai.openai-compatible']?.state).toBe('untested');
});

test('a delayed keychain read for A still tests A if B is saved before the read finishes', async () => {
  const { pending } = await stageProviderKey(B, second);
  resetVaultMemory();
  let resolve!: (value: string) => void;
  jest.spyOn(keychain, 'read').mockImplementationOnce(
    () =>
      new Promise<string>((done) => {
        resolve = done;
      }),
  );
  const delayed = testKey('ai.openai-compatible');
  await saveProviderDraft(B, pending);
  resolve(first);
  await delayed;
  latestCall(A, first);
  createLanguageModel(state().provider!);
  latestCall(B, second);
  noSecrets(pending);
});

test('same-endpoint replacement survives a failed read-back and a cold keychain reload before retry', async () => {
  const previousId = savedProviderKey(A)!;
  const { pending } = await stageProviderKey(A, second);
  const candidateId = pending!.entry.id;
  expect(candidateId).not.toBe(previousId);
  let readAfterWrite = false;
  jest
    .spyOn(keychain, 'read')
    .mockResolvedValueOnce(null)
    .mockImplementationOnce(async (name) => {
      readAfterWrite = name === secretItemName(candidateId) && items.get(name) === second;
      throw new Error('Read-back failed');
    });
  await expect(saveProviderDraft(A, pending)).rejects.toThrow();
  expect(readAfterWrite).toBe(true);
  expect(items.has(secretItemName(candidateId))).toBe(false);
  resetVaultMemory();
  await loadSecrets([savedProviderKey(state().provider!)!]);
  createLanguageModel(state().provider!);
  latestCall(A, first);
  const { endpointKeys } = state();
  expect(Object.values(endpointKeys)).not.toContain(candidateId);
  // The pending draft was not persisted. A retry after restart is a new entry.
  const retry = await stageProviderKey(A, second);
  await saveProviderDraft(A, retry.pending);
  expect(savedProviderKey(A)).toBe(retry.pending!.entry.id);
  expect(items.has(secretItemName(previousId))).toBe(false);
  resetVaultMemory();
  await loadSecrets([savedProviderKey(state().provider!)!]);
  createLanguageModel(state().provider!);
  latestCall(A, second);
  noSecrets(pending);
});

test('a failed settings write rolls back the binding before removing a newly verified replacement', async () => {
  const { pending } = await stageProviderKey(A, second);
  const original = jest.mocked(AsyncStorage.setItem).getMockImplementation();
  let refuse = true;
  jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key, data) => {
    if (key === 'ai-assistant-storage' && refuse) {
      refuse = false;
      throw new Error('Settings storage unavailable');
    }
    await original?.(key, data);
  });
  await expect(saveProviderDraft(A, pending)).rejects.toThrow();
  expect(refuse).toBe(false);
  expect(state().provider).toBe(A);
  expect(items.has(secretItemName(pending!.entry.id))).toBe(false);
  resetVaultMemory();
  await loadSecrets([savedProviderKey(A)!]);
  createLanguageModel(state().provider!);
  latestCall(A, first);
  noSecrets(pending);
});

test('disconnect retains the legacy endpoint binding, unrelated keys and custom instructions after a restart', async () => {
  await state().setCustomPrompt('Test instruction');
  const previous = state().provider!;
  await expect(state().clearProvider(previous)).resolves.toBe(true);
  await useAIAssistantStore.persist.rehydrate();
  expect(state().provider).toBeNull();
  expect(state().isConfigured()).toBe(false);
  expect(state().customPrompt).toBe('Test instruction');
  expect(savedProviderKey(A)).toEqual('ai.openai-compatible');
  expect(savedProviderKey(B)).toBeUndefined();
  expect(peekSecret('ai.openai-compatible') === first).toBe(true);
  noSecrets();
});
test('an old confirmation or a failed save never disconnects a different or unreadable provider', async () => {
  expect(await state().clearProvider({ ...A })).toBe(false);
  const prev = state().provider!;
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('mock disk full'));
  await expect(state().clearProvider(prev)).resolves.toBe(false);
  expect(state().provider).toBe(prev);
  await useAIAssistantStore.persist.rehydrate();
  expect(state().provider).toEqual(prev);
  expect(peekSecret('ai.openai-compatible') === first).toBe(true);
  noSecrets();
});
