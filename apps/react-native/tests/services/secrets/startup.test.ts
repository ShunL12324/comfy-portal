import AsyncStorage from '@react-native-async-storage/async-storage';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { keychain } from '@/services/secure-store';
import { retrySecrets, startSecrets } from '@/services/secrets/startup';
import { peekSecret, resetVaultMemory, secretItemName } from '@/services/secrets/vault';
import { failures, items } from '../../support/fake-keychain';

jest.mock('@/services/secure-store', () => jest.requireActual('../../support/fake-keychain').secureStoreModule);
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));

it('retries unindexed legacy connections after unlock, recovering an existing item and migrating only the missing one', async () => {
  const original = 'fake-old-copy-0001';
  const newer = 'fake-replacement-0002';
  const onlyCopy = 'fake-only-copy-0003';
  const a = secretItemName('server.a');
  const b = secretItemName('server.b');
  const server = (id: string, token: string) => ({
    id,
    name: id,
    host: id + '.test',
    port: 8188,
    useSSL: 'Auto',
    token,
  });
  const index = useKeyIndexStore.getState;
  const tokens = () => useServersStore.getState().servers.map((entry) => entry.token);
  const write = jest.spyOn(keychain, 'write');
  await Promise.all([useServersStore.persist.rehydrate(), useKeyIndexStore.persist.rehydrate()]);
  await AsyncStorage.setItem(
    'servers-storage',
    JSON.stringify({ version: 0, state: { servers: [server('a', original), server('b', onlyCopy)] } }),
  );
  await useServersStore.persist.rehydrate();
  items.set(a, newer);
  failures.read = true;
  await startSecrets();
  expect(index()).toMatchObject({ ready: true, unreadable: true, entries: {} });
  expect(tokens()).toEqual([undefined, undefined]);
  expect(await retrySecrets()).toBe(false);
  expect(index().unreadable).toBe(true);
  expect(write).not.toHaveBeenCalled();
  expect(items.get(a)).toBe(newer);
  expect(items.has(b)).toBe(false);
  const saved = await AsyncStorage.getItem('servers-storage');
  expect(saved).toContain(original);
  expect(saved).toContain(onlyCopy);
  failures.read = false;
  await expect(retrySecrets()).resolves.toBe(true);
  expect(index().unreadable).toBe(false);
  expect(tokens()).toEqual([newer, onlyCopy]);
  expect(index().entries['server.a']).toMatchObject({ lastFour: '0002', state: 'untested' });
  expect(index().entries['server.b']).toMatchObject({ lastFour: '0003', state: 'untested' });
  expect(write.mock.calls.map(([name]) => name)).toEqual([b]);
  expect(items.get(a)).toBe(newer);
  expect(items.get(b)).toBe(onlyCopy);
  const flushed = await AsyncStorage.getItem('servers-storage');
  for (const token of [original, newer, onlyCopy]) expect(flushed).not.toContain(token);
  resetVaultMemory();
  await useServersStore.persist.rehydrate();
  await useKeyIndexStore.persist.rehydrate();
  await expect(retrySecrets()).resolves.toBe(true);
  expect(peekSecret('server.a')).toBe(newer);
  expect(tokens()).toEqual([newer, onlyCopy]);
  expect(write).toHaveBeenCalledTimes(1);
});
