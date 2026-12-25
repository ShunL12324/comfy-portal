import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch } from 'expo/fetch';
import { useServersStore } from '@/features/server/stores/server-store';
import { fetchServerMetrics } from '@/features/server/services/server-metrics';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { serverSecretId, type SecretId } from '@/services/secrets/catalog';
import { removeKey, storeKey } from '@/features/keys/services/keys';
import { injectServerTokens, migrateServerTokens } from '@/services/secrets/migrate';
import { loadSecrets, peekSecret, resetVaultMemory } from '@/services/secrets/vault';
import { keychain } from '@/services/secure-store';
import { resetKeys, seedKeys } from '../../../support/keys';
import { failures, items } from '../../../support/fake-keychain';
import { retrySecrets } from '@/services/secrets/startup';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));
jest.mock('@/features/server/utils/server-sync', () => ({}));
jest.mock('@/services/server-scheme', () => ({ resolveScheme: async () => 'https', seedScheme: jest.fn() }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/utils/uuid', () => {
  let serial = 0;
  return { generateUUID: () => 'slot-' + ++serial };
});
const A = 'fake-A-credential';
const B = 'fake-B-credential';
const id = 'studio';
const firstKey = serverSecretId(id);
const store = useServersStore.getState;
const server = () => store().servers[0];
const index = useKeyIndexStore.getState;
const seen = () =>
  jest.mocked(fetch).mock.calls.map(([url, options]) => [url, (options!.headers as Headers).get('Authorization')]);

async function restart() {
  resetVaultMemory();
  await useServersStore.persist.rehydrate();
  await useKeyIndexStore.persist.rehydrate();
  const { missing } = await loadSecrets(Object.keys(index().entries) as SecretId[]);
  for (const key of missing) index().remove(key);
  await migrateServerTokens();
  injectServerTokens();
}
beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([useServersStore.persist.rehydrate(), useKeyIndexStore.persist.rehydrate()]);
  resetKeys();
  await seedKeys({ [firstKey]: A });
  useServersStore.setState({
    servers: [{ id, name: 'Studio', host: 'a.example', port: 8188, useSSL: 'Auto', token: A, status: 'online' }],
  });
  jest.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({}) } as any);
});
afterEach(() => jest.restoreAllMocks());

it('sends A only to A, sends no credentials to B until B is configured, and reads only B after a restart', async () => {
  await fetchServerMetrics(server());
  await expect(store().updateServer(id, { host: 'b.example' })).resolves.toBe(true);
  const key = serverSecretId(id, server().tokenSlot);
  expect(key).not.toBe(firstKey);
  expect(peekSecret(firstKey)).toBeUndefined();
  expect(items.has('cp.secret.' + firstKey)).toBe(false);
  expect(index().entries[firstKey]).toBeUndefined();
  await fetchServerMetrics(server());
  // Simulate a stale keychain and index entry surviving an older installation.
  await seedKeys({ [firstKey]: A });
  await restart();
  expect(server().token).toBeUndefined();
  await fetchServerMetrics(server());
  await seedKeys({ [key]: B });
  injectServerTokens();
  await fetchServerMetrics(server());
  await restart();
  await fetchServerMetrics(server());
  expect(seen()).toEqual([
    ['https://a.example:8188/system_stats', 'Bearer ' + A],
    ['https://b.example:8188/system_stats', null],
    ['https://b.example:8188/system_stats', null],
    ['https://b.example:8188/system_stats', 'Bearer ' + B],
    ['https://b.example:8188/system_stats', 'Bearer ' + B],
  ]);
  const saved = await AsyncStorage.getItem('servers-storage');
  expect(saved).not.toContain(A);
  expect(saved).not.toContain(B);
});

it.each([{ host: 'other.example' }, { port: 8199 }, { useSSL: 'Always' as const }])(
  'rotates a slot for %j, including on returning to A',
  async (change) => {
    const before = server();
    await store().updateServer(id, { name: 'Home' });
    expect(sameConnection(before, server())).toBe(true);
    await store().updateServer(id, { ...change, token: A });
    const changed = server().tokenSlot;
    expect(changed).toBeTruthy();
    expect(server().token).toBeUndefined();
    await store().updateServer(id, { host: before.host, port: before.port, useSSL: before.useSSL });
    expect(server().tokenSlot).not.toBe(changed);
    expect(sameConnection(before, server())).toBe(false);
    expect(server().token).toBeUndefined();
  },
);

it('preserves the previous address and credential when persisting the new address fails', async () => {
  const remove = jest.spyOn(keychain, 'remove');
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk'));
  await expect(store().updateServer(id, { host: 'b.example' })).resolves.toBe(false);
  expect(server()).toMatchObject({ host: 'a.example', token: A });
  expect(remove).not.toHaveBeenCalled();
  expect(index().entries[firstKey]).toBeDefined();
  await restart();
  expect(server()).toMatchObject({ host: 'a.example', token: A });
  await fetchServerMetrics(server());
  expect(seen()).toEqual([['https://a.example:8188/system_stats', 'Bearer ' + A]]);
});

it('removes an uncached credential from its exact old slot, even if the connection is deleted later', async () => {
  resetVaultMemory();
  await store().updateServer(id, { host: 'b.example' });
  expect(items.has('cp.secret.' + firstKey)).toBe(false);
  const key = serverSecretId(id, server().tokenSlot);
  await seedKeys({ [key]: B });
  resetVaultMemory();
  await expect(store().removeServer(id)).resolves.toBe(true);
  expect(items.has('cp.secret.' + key)).toBe(false);
  expect(index().entries[key]).toBeUndefined();
  expect(store().servers).toHaveLength(0);
});

it('a failed deletion cannot make a stale key available to B, even after a restart', async () => {
  jest.spyOn(keychain, 'remove').mockRejectedValueOnce(new Error('locked'));
  await store().updateServer(id, { host: 'b.example' });
  expect(items.get('cp.secret.' + firstKey)).toBe(A);
  injectServerTokens();
  expect(server().token).toBeUndefined();
  await restart();
  expect(server()).toMatchObject({ host: 'b.example' });
  expect(server().token).toBeUndefined();
});

it.each(['remove', 'replace'] as const)(
  'a failed first server-list write after %s cannot undo a completed keychain change',
  async (operation) => {
    const expected = operation === 'remove' ? undefined : B;
    const write = jest.mocked(AsyncStorage.setItem);
    const normal = write.getMockImplementation()!;
    let failOnce = true;
    write.mockClear();
    write.mockImplementation(async (name, value) => {
      if (name === 'servers-storage' && failOnce) {
        failOnce = false;
        throw new Error('disk');
      }
      return normal(name, value);
    });
    try {
      if (operation === 'remove') await removeKey(firstKey);
      else await storeKey(firstKey, B);
      await Promise.resolve();
      expect(failOnce).toBe(false);
      const inMemory = server().token;
      const beforeRestart = await AsyncStorage.getItem('servers-storage');
      await fetchServerMetrics(server());
      await restart();
      await fetchServerMetrics(server());
      const header = expected ? 'Bearer ' + expected : null;
      const afterRestart = await AsyncStorage.getItem('servers-storage');
      expect({
        inMemoryMatches: inMemory === expected,
        afterRestartMatches: server().token === expected,
        keychainMatches: items.get('cp.secret.' + firstKey) === expected,
        onDiskBefore: beforeRestart?.includes(A) || beforeRestart?.includes(B),
        onDiskAfter: afterRestart?.includes(A) || afterRestart?.includes(B),
        anyPlaintextWrite: write.mock.calls.some(
          ([key, body]) => key === 'servers-storage' && (body.includes(A) || body.includes(B)),
        ),
        requests: seen().map(([url, auth]) => [url, auth === header]),
      }).toEqual({
        inMemoryMatches: true,
        afterRestartMatches: true,
        keychainMatches: true,
        onDiskBefore: false,
        onDiskAfter: false,
        anyPlaintextWrite: false,
        requests: [
          ['https://a.example:8188/system_stats', true],
          ['https://a.example:8188/system_stats', true],
        ],
      });
    } finally {
      write.mockImplementation(normal);
    }
  },
);

it('keeps a legacy copy only for migration when its indexed replacement is locked, then sends only the replacement', async () => {
  const old = 'fake-original-disk-copy';
  await AsyncStorage.setItem(
    'servers-storage',
    JSON.stringify({ version: 0, state: { servers: [{ ...server(), token: old }] } }),
  );
  failures.read = true;
  await restart();
  expect(server().token).toBeUndefined();
  expect(await AsyncStorage.getItem('servers-storage')).toContain(old);
  await fetchServerMetrics(server());
  failures.read = false;
  await expect(retrySecrets()).resolves.toBe(true);
  await fetchServerMetrics(server());
  await restart();
  await fetchServerMetrics(server());
  expect(seen()).toEqual([
    ['https://a.example:8188/system_stats', null],
    ['https://a.example:8188/system_stats', 'Bearer ' + A],
    ['https://a.example:8188/system_stats', 'Bearer ' + A],
  ]);
  expect(await AsyncStorage.getItem('servers-storage')).not.toContain(old);
  expect(await AsyncStorage.getItem('servers-storage')).not.toContain(A);
});

it.each(['move', 'remove'] as const)(
  'ignores an unindexed recovery read that returns after a connection %s',
  async (operation) => {
    resetKeys();
    await AsyncStorage.setItem(
      'servers-storage',
      JSON.stringify({ version: 0, state: { servers: [{ ...server(), token: 'fake-original' }] } }),
    );
    await useServersStore.persist.rehydrate();
    let finish!: (value: string | null) => void;
    const reading = new Promise<string | null>((resolve) => {
      finish = resolve;
    });
    const read = jest.spyOn(keychain, 'read').mockReturnValueOnce(reading);
    const write = jest.spyOn(keychain, 'write');
    const recovery = migrateServerTokens();
    expect(read).toHaveBeenCalledTimes(1);
    const edit = operation === 'remove' ? store().removeServer(id) : store().updateServer(id, { host: 'b.example' });
    finish(operation === 'remove' ? A : null);
    await edit;
    await expect(recovery).resolves.toBe('moved');
    injectServerTokens();
    expect(write).not.toHaveBeenCalled();
    expect(peekSecret(firstKey)).toBeUndefined();
    expect(index().entries[firstKey]).toBeUndefined();
    expect(server()?.token).toBeUndefined();
    expect(await AsyncStorage.getItem('servers-storage')).not.toContain('fake-original');
    await restart();
    if (operation === 'remove') expect(server()).toBeUndefined();
    else {
      await fetchServerMetrics(server());
      expect(seen()).toEqual([['https://b.example:8188/system_stats', null]]);
    }
  },
);

it.each(['connections', 'workflows'] as const)(
  'failed removal (%s) retains the link, credential and local transcripts',
  async (file) => {
    const library = useWorkflowStore.getState;
    const transcript = useChatSessionStore.getState;
    useWorkflowStore.setState({ assets: [], bindings: [], workflow: [] });
    const workflowId = library().addWorkflow({ serverId: id, name: 'Local', addMethod: 'file', data: {} });
    transcript().setMessages(id, workflowId, [
      { id: 'test', role: 'user', parts: [{ type: 'text', text: 'example' }] },
    ]);
    const before = server();
    const fail = jest.mocked(AsyncStorage.setItem);
    if (file === 'workflows') fail.mockResolvedValueOnce(undefined);
    fail.mockRejectedValueOnce(new Error('disk full'));
    await expect(store().removeServer(id)).resolves.toBe(false);
    expect(server()).toBe(before);
    expect(library().workflow[0].id).toBe(workflowId);
    expect(peekSecret(firstKey)).toBe(A);
    expect(transcript().sessions[id + ':' + workflowId].messages).toHaveLength(1);
    await expect(store().removeServer(id)).resolves.toBe(true);
    expect(library().workflow).toHaveLength(0);
    expect(library().assets[0].name).toBe('Local');
    expect(peekSecret(firstKey)).toBeUndefined();
    expect(transcript().sessions[id + ':' + workflowId].messages).toHaveLength(1);
  },
);
