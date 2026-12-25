import type { Server } from '@/features/server/types';
import { useServersStore } from '@/features/server/stores/server-store';
import { removeKey, saveKey, serverTokenGuard, storeKey, testKey } from '@/features/keys/services/keys';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { buildServerUrl, fetchWithAuth } from '@/services/network';
import { keychain } from '@/services/secure-store';
import { serverSecretId } from '@/services/secrets/catalog';
import { deleteSecret, loadSecrets, peekSecret, resetVaultMemory, secretItemName } from '@/services/secrets/vault';
import { resetKeys } from '../../../support/keys';
import { items } from '../../../support/fake-keychain';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/services/network', () => ({
  ...jest.requireActual('@/services/network'),
  buildServerUrl: jest.fn(),
  fetchWithAuth: jest.fn(),
}));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));

const A: Server = { id: 'studio', name: 'Studio', host: 'a.test', port: 8188, useSSL: 'Always', status: 'offline' };
const B: Server = { ...A, host: 'b.test', tokenSlot: 'new-destination' };
const first = serverSecretId(A.id);
const second = serverSecretId(B.id, B.tokenSlot);
const tokenA = 'fake-test-server-first';
const tokenB = 'fake-test-server-second';
const replacement = 'fake-replace-first';
const resolveUrl = jest.mocked(buildServerUrl);
const send = jest.mocked(fetchWithAuth);
const current = () => useServersStore.getState().servers[0];
const index = useKeyIndexStore.getState;
const address = (server: Server) => 'https://' + server.host + ':' + server.port + '/system_stats';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(async () => {
  jest.clearAllMocks();
  resetKeys();
  resolveUrl.mockImplementation(async (_ssl, host, port, path) => 'https://' + host + ':' + port + path);
  send.mockImplementation(async () => new Response('', { status: 200 }));
  useServersStore.setState({ servers: [A] });
  await storeKey(first, tokenA);
});

afterEach(() => jest.restoreAllMocks());

function safeResult(data: unknown) {
  const record = JSON.stringify(data);
  expect([tokenA, tokenB, replacement].some((value) => record.includes(value))).toBe(false);
}

async function retire(change: 'retarget' | 'remove') {
  useServersStore.setState({ servers: change === 'remove' ? [] : [B] });
  index().remove(first);
  const removed = deleteSecret(first);
  if (change === 'retarget') await storeKey(second, tokenB);
  await removed;
}

describe.each(['retarget', 'remove'] as const)('%s a server during an open token operation', (change) => {
  test.each(['keychain read', 'address resolution', 'response', 'keychain write'] as const)(
    'at %s the old operation cannot send to another host or update the new key',
    async (phase) => {
      const entered = deferred<void>();
      const gate = deferred<void>();
      const pause = async () => {
        entered.resolve();
        await gate.promise;
      };
      if (phase === 'keychain read') {
        resetVaultMemory();
        jest.spyOn(keychain, 'read').mockImplementationOnce(async () => {
          await pause();
          return tokenA;
        });
      }
      if (phase === 'address resolution') {
        resolveUrl.mockImplementationOnce(async () => {
          await pause();
          return address(A);
        });
      }
      if (phase === 'response') {
        send.mockImplementationOnce(async () => {
          await pause();
          return new Response('fake-body', { status: 401 });
        });
      }
      if (phase === 'keychain write') {
        jest.spyOn(keychain, 'write').mockImplementationOnce(async (name, value) => {
          await pause();
          items.set(name, value);
        });
      }
      const guard = serverTokenGuard(first);
      const context = { serverCurrent: guard };
      const operation = phase === 'keychain write' ? saveKey(first, replacement, { context }) : testKey(first, context);
      const rejected = expect(operation).rejects.toThrow(/changed/);
      await entered.promise;
      const updating = retire(change);
      gate.resolve();
      await Promise.all([updating, rejected]);
      expect(guard()).toBe(false);
      const expected = phase === 'keychain read' || phase === 'address resolution' ? [] : [address(A)];
      expect(send.mock.calls.map(([url]) => url)).toEqual(expected);
      if (expected.length)
        expect(send.mock.calls[0][1] === (phase === 'keychain write' ? replacement : tokenA)).toBe(true);
      expect(index().entries[first]).toBeUndefined();
      expect(items.has(secretItemName(first))).toBe(false);
      expect(peekSecret(first)).toBeUndefined();
      if (change === 'retarget') {
        expect(current().token === tokenB).toBe(true);
        expect(index().entries[second]?.state).toBe('untested');
      } else expect(current()).toBeUndefined();
      resetVaultMemory();
      await loadSecrets([first, second]);
      expect(peekSecret(first)).toBeUndefined();
      expect(peekSecret(second) === (change === 'retarget' ? tokenB : undefined)).toBe(true);
      safeResult([context, index().entries]);
    },
  );
});

test('an already open panel cannot test, overwrite or remove a token after A to B to A', async () => {
  const context = { serverCurrent: serverTokenGuard(first) };
  await retire('retarget');
  const again = { ...A, tokenSlot: 'destination-again' };
  const last = serverSecretId(again.id, again.tokenSlot);
  useServersStore.setState({ servers: [again] });
  await storeKey(last, tokenA);
  await expect(testKey(first, context)).rejects.toThrow(/changed/);
  await expect(saveKey(first, replacement, { context })).rejects.toThrow(/changed/);
  await expect(removeKey(first, context)).rejects.toThrow(/changed/);
  await expect(saveKey(first, replacement)).rejects.toThrow(/changed/);
  expect(resolveUrl).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(peekSecret(last) === tokenA).toBe(true);
  expect(current().token === tokenA).toBe(true);
});

test('an unchanged destination can be renamed, then its token can be replaced and verified', async () => {
  const context = { serverCurrent: serverTokenGuard(first) };
  useServersStore.setState({ servers: [{ ...current(), name: 'Renamed' }] });
  expect(context.serverCurrent()).toBe(true);
  const saved = await saveKey(first, replacement, { context });
  expect(saved).toMatchObject({ state: 'valid', saved: true, account: 'Renamed' });
  await testKey(first);
  expect(send.mock.calls.map(([url]) => url)).toEqual([address(A), address(A)]);
  expect(send.mock.calls.every(([, token]) => token === replacement)).toBe(true);
  expect(current().token === replacement).toBe(true);
  expect(context.serverCurrent()).toBe(false);
  safeResult([saved, index().entries]);
});

test('the new slot can send only its own value, old panels stay inactive', async () => {
  const context = { serverCurrent: serverTokenGuard(first) };
  await retire('retarget');
  await expect(testKey(first, context)).rejects.toThrow(/changed/);
  const result = await testKey(second);
  expect(result.state).toBe('valid');
  expect(send.mock.calls.map(([url]) => url)).toEqual([address(B)]);
  expect(send.mock.calls[0][1] === tokenB).toBe(true);
  safeResult(result);
});
