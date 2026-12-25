import AsyncStorage from '@react-native-async-storage/async-storage';
import { keychain } from '@/services/secure-store';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import {
  injectServerTokens,
  LEGACY_CLOUD_ITEM,
  migrateAIKey,
  migrateCloudCredentials,
  migrateServerTokens,
} from '@/services/secrets/migrate';
import { peekSecret, writeSecret, resetVaultMemory } from '@/services/secrets/vault';
import { failures, items } from '../../support/fake-keychain';
import { resetKeys } from '../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../support/fake-keychain').secureStoreModule);
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));

/** The shared keychain item as the old credentials store wrote it. Every value is fake. */
const legacyBlob = (state: Record<string, unknown>) => JSON.stringify({ state, version: 0 });
const LEGACY = {
  vastApiKey: 'fake-vast-key-0001',
  runpodApiKey: '',
  civitaiApiKey: 'fake-civitai-key-0001',
  huggingFaceToken: 'hf_fake_token_0001',
  launchVariables: [
    { name: 'NANOGPT_API_KEY', value: 'fake-nano-value-0001' },
    { name: 'BROKEN', value: '' },
  ],
};
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const server = (id: string, token?: string): Server => ({
  id,
  name: `Server ${id}`,
  host: '192.168.1.24',
  port: 8188,
  useSSL: 'Auto',
  token,
  status: 'offline',
});

beforeEach(async () => {
  resetKeys();
  await AsyncStorage.clear();
  useAIAssistantStore.setState({ provider: null });
  useServersStore.setState({ servers: [] });
});

describe('cloud keys and server variables', () => {
  test('each moves to its own keychain item and an Untested entry; the shared item goes last', async () => {
    items.set(LEGACY_CLOUD_ITEM, legacyBlob(LEGACY));
    await expect(migrateCloudCredentials()).resolves.toBe('moved');
    expect(peekSecret('vast')).toBe('fake-vast-key-0001');
    expect(peekSecret('civitai')).toBe('fake-civitai-key-0001');
    expect(peekSecret('hf')).toBe('hf_fake_token_0001');
    expect(peekSecret('var.NANOGPT_API_KEY')).toBe('fake-nano-value-0001');
    expect(peekSecret('runpod')).toBeUndefined();
    expect(items.has(LEGACY_CLOUD_ITEM)).toBe(false);
    const { entries } = useKeyIndexStore.getState();
    expect(Object.keys(entries).sort()).toEqual(['civitai', 'hf', 'var.NANOGPT_API_KEY', 'vast']);
    expect(entries.vast).toMatchObject({ state: 'untested', lastFour: '0001' });
    expect(entries['var.NANOGPT_API_KEY']).toMatchObject({
      kind: 'variable',
      name: 'NANOGPT_API_KEY',
      sendToLaunch: true,
    });
    // Run again: nothing left to move.
    await expect(migrateCloudCredentials()).resolves.toBe('none');
  });

  test('a failed write keeps the shared item, and the next start finishes without losing a key', async () => {
    items.set(LEGACY_CLOUD_ITEM, legacyBlob(LEGACY));
    failures.write = true;
    await expect(migrateCloudCredentials()).resolves.toBe('kept');
    expect(items.get(LEGACY_CLOUD_ITEM)).toBe(legacyBlob(LEGACY));
    expect(useKeyIndexStore.getState().entries).toEqual({});

    failures.write = false;
    await expect(migrateCloudCredentials()).resolves.toBe('moved');
    expect(peekSecret('vast')).toBe('fake-vast-key-0001');
    expect(items.has(LEGACY_CLOUD_ITEM)).toBe(false);
  });

  test('a key written while the old copy waited is never overwritten by it', async () => {
    items.set(LEGACY_CLOUD_ITEM, legacyBlob(LEGACY));
    await writeSecret('vast', 'fake-vast-key-new');
    useKeyIndexStore.getState().put('vast', { lastFour: '-new' });
    await migrateCloudCredentials();
    expect(peekSecret('vast')).toBe('fake-vast-key-new');
  });

  test('an indexed, cold key cannot be replaced by a plaintext legacy value during a failed read', async () => {
    items.set(LEGACY_CLOUD_ITEM, legacyBlob({ vastApiKey: 'old-example' }));
    await writeSecret('vast', 'new-example');
    useKeyIndexStore.getState().put('vast', { state: 'valid' });
    resetVaultMemory();
    failures.read = true;
    await expect(migrateCloudCredentials()).resolves.toBe('kept');
    expect(items.get('cp.secret.vast')).toBe('new-example');
    expect(items.has(LEGACY_CLOUD_ITEM)).toBe(true);
    failures.read = false;
    await expect(migrateCloudCredentials()).resolves.toBe('moved');
    expect(peekSecret('vast')).toBe('new-example');
    expect(items.has(LEGACY_CLOUD_ITEM)).toBe(false);
    expect(useKeyIndexStore.getState().entries.vast?.state).toBe('valid');
  });

  test('an unreadable shared item is kept as it is', async () => {
    items.set(LEGACY_CLOUD_ITEM, '{not json');
    await expect(migrateCloudCredentials()).resolves.toBe('kept');
    expect(items.get(LEGACY_CLOUD_ITEM)).toBe('{not json');
  });
});

describe('the AI provider key', () => {
  const provider = {
    id: 'p1',
    type: 'anthropic' as const,
    name: 'Anthropic',
    apiKey: 'sk-fake-anthropic-0001',
    modelName: 'claude-sonnet-4-5',
    temperature: 0.7,
  };

  test('moves to its provider type and leaves the saved provider only after the vault holds it', async () => {
    useAIAssistantStore.setState({ provider });
    await expect(migrateAIKey()).resolves.toBe('moved');
    expect(peekSecret('ai.anthropic')).toBe('sk-fake-anthropic-0001');
    expect(useAIAssistantStore.getState().provider).not.toHaveProperty('apiKey', expect.anything());
    expect(useAIAssistantStore.getState().provider?.modelName).toBe('claude-sonnet-4-5');
    expect(useAIAssistantStore.getState().isConfigured()).toBe(true);
    await flush();
    expect(await AsyncStorage.getItem('ai-assistant-storage')).not.toContain('sk-fake-anthropic-0001');
  });

  test('a failed write keeps the key where it was', async () => {
    useAIAssistantStore.setState({ provider });
    failures.write = true;
    await expect(migrateAIKey()).rejects.toThrow();
    expect(useAIAssistantStore.getState().provider?.apiKey).toBe('sk-fake-anthropic-0001');
    expect(useKeyIndexStore.getState().entries).toEqual({});
  });
});

describe('ComfyUI server tokens', () => {
  async function restore(...servers: Server[]) {
    await AsyncStorage.setItem('servers-storage', legacyBlob({ servers }));
    await useServersStore.persist.rehydrate();
  }

  test('a cold unindexed item already in the keychain wins without a replacement write', async () => {
    await restore(server('a', 'fake-original-0001'));
    items.set('cp.secret.server.a', 'fake-existing-0002');
    const write = jest.spyOn(keychain, 'write');
    try {
      await expect(migrateServerTokens()).resolves.toBe('moved');
      injectServerTokens();
      expect(write).not.toHaveBeenCalled();
      expect(useKeyIndexStore.getState().entries['server.a']).toMatchObject({ lastFour: '0002' });
      expect(useServersStore.getState().servers[0].token).toBe('fake-existing-0002');
      expect(items.get('cp.secret.server.a')).toBe('fake-existing-0002');
      expect(await AsyncStorage.getItem('servers-storage')).not.toContain('fake-');
    } finally {
      write.mockRestore();
    }
  });

  test('a runtime credential cannot become a plaintext migration source after the vault cache is lost', async () => {
    await restore(server('a'));
    const token = 'fake-runtime-only';
    useServersStore.setState({ servers: [server('a', token)] });
    await useServersStore.getState().updateServer('a', { name: 'Home' });
    await expect(migrateServerTokens()).resolves.toBe('none');
    expect(await AsyncStorage.getItem('servers-storage')).not.toContain(token);
    expect(peekSecret('server.a')).toBeUndefined();
  });

  test('an old copy on a rotated connection is never used, saved again or migrated', async () => {
    await restore({ ...server('a', 'fake-stale'), tokenSlot: 'changed' });
    expect(useServersStore.getState().servers[0].token).toBeUndefined();
    await expect(migrateServerTokens()).resolves.toBe('none');
    await useServersStore.getState().updateServer('a', { name: 'Home' });
    expect(await AsyncStorage.getItem('servers-storage')).not.toContain('fake-stale');
    expect(items.size).toBe(0);
  });

  test('move to the vault; the server list stops saving them and keeps them in memory', async () => {
    await restore(server('a', 'fake-server-token-0001'), server('b'));
    expect(useServersStore.getState().servers[0].token).toBeUndefined();
    await expect(migrateServerTokens()).resolves.toBe('moved');
    injectServerTokens();
    expect(peekSecret('server.a')).toBe('fake-server-token-0001');
    expect(useKeyIndexStore.getState().entries['server.a']).toMatchObject({ kind: 'server', state: 'untested' });
    expect(useServersStore.getState().servers[0].token).toBe('fake-server-token-0001');
    await flush();
    expect(await AsyncStorage.getItem('servers-storage')).not.toContain('fake-server-token-0001');
  });

  test('a failed write keeps the token saved where it was', async () => {
    await restore(server('a', 'fake-server-token-0002'));
    failures.write = true;
    await expect(migrateServerTokens()).resolves.toBe('kept');
    await flush();
    expect(await AsyncStorage.getItem('servers-storage')).toContain('fake-server-token-0002');
  });

  test('at startup each connection gets its token from the vault', async () => {
    useServersStore.setState({ servers: [server('a'), server('b')] });
    await writeSecret('server.b', 'fake-server-token-0003');
    injectServerTokens();
    const [a, b] = useServersStore.getState().servers;
    expect(a.token).toBeUndefined();
    expect(b.token).toBe('fake-server-token-0003');
  });

  test('a locked server token wins over an older plaintext copy once the vault can be read', async () => {
    await restore(server('a', 'older-fake'));
    await writeSecret('server.a', 'newer-fake');
    useKeyIndexStore.getState().put('server.a', { state: 'valid' });
    resetVaultMemory();
    failures.read = true;
    await expect(migrateServerTokens()).resolves.toBe('kept');
    injectServerTokens();
    expect(useServersStore.getState().servers[0].token).toBeUndefined();
    expect(items.get('cp.secret.server.a')).toBe('newer-fake');
    expect(await AsyncStorage.getItem('servers-storage')).toContain('older-fake');
    failures.read = false;
    await expect(migrateServerTokens()).resolves.toBe('moved');
    injectServerTokens();
    expect(useServersStore.getState().servers[0].token).toBe('newer-fake');
    expect(await AsyncStorage.getItem('servers-storage')).not.toContain('older-fake');
    expect(await AsyncStorage.getItem('servers-storage')).not.toContain('newer-fake');
  });

  test('removing a server forgets its token', async () => {
    await restore(server('a', 'fake-server-token-0004'));
    await migrateServerTokens();
    await useServersStore.getState().removeServer('a');
    await flush();
    expect(useKeyIndexStore.getState().entries['server.a']).toBeUndefined();
    expect(items.has('cp.secret.server.a')).toBe(false);
  });
});
