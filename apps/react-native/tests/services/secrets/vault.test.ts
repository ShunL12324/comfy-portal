import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import {
  deleteSecret,
  hasSecret,
  loadSecrets,
  MissingSecretError,
  peekSecret,
  resetVaultMemory,
  secretFetch,
  secretItemName,
  VaultError,
  withSecret,
  writeSecret,
} from '@/services/secrets/vault';
import { keychain } from '@/services/secure-store';
import { failures, items } from '../../support/fake-keychain';
import { resetKeys } from '../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../support/fake-keychain').secureStoreModule);

beforeEach(resetKeys);
afterEach(() => jest.restoreAllMocks());

test('a key is one keychain item of its own, kept only once the keychain reads it back', async () => {
  await writeSecret('vast', '  fake-vast-key-0001 ');
  expect(items.get(secretItemName('vast'))).toBe('fake-vast-key-0001');
  expect(items.get('cp.secret.vast')).toBe('fake-vast-key-0001');
  expect(peekSecret('vast')).toBe('fake-vast-key-0001');

  // A write the keychain doesn't keep fails, and memory keeps the old value.
  failures.keep = true;
  await expect(writeSecret('vast', 'fake-vast-key-0002')).rejects.toBeInstanceOf(VaultError);
  expect(peekSecret('vast')).toBe('fake-vast-key-0001');

  await expect(writeSecret('runpod', '   ')).rejects.toBeInstanceOf(VaultError);
});

test('withSecret hands the value to the caller only, from memory or the keychain', async () => {
  await expect(withSecret('hf', (value) => value.length)).rejects.toBeInstanceOf(MissingSecretError);
  items.set('cp.secret.hf', 'hf_fake_token_0001');
  // Not in memory yet (another process wrote it, or startup hasn't read it): read on demand.
  await expect(withSecret('hf', (value) => value.endsWith('0001'))).resolves.toBe(true);
  expect(hasSecret('hf')).toBe(true);

  resetVaultMemory();
  failures.read = true;
  await expect(withSecret('hf', () => 'never')).rejects.toBeInstanceOf(VaultError);
});

test('secretFetch sends the key as a header and marks it Rejected when refused', async () => {
  await writeSecret('civitai', 'fake-civitai-key-0001');
  useKeyIndexStore.getState().put('civitai', { lastFour: '0001' });
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
  const response = await secretFetch('civitai', 'https://civitai.com/api/v1/me');
  expect(response.status).toBe(401);
  const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
  expect(headers.get('Authorization')).toBe('Bearer fake-civitai-key-0001');
  expect(useKeyIndexStore.getState().entries.civitai).toMatchObject({
    state: 'rejected',
    detail: 'civitai.com answered 401',
  });
});

test('startup reads what the index lists: a missing item is reported, a locked keychain drops nothing', async () => {
  items.set('cp.secret.vast', 'fake-vast-key-0003');
  const loaded = await loadSecrets(['vast', 'runpod']);
  expect(loaded).toEqual({ missing: ['runpod'], unreadable: false });
  expect(peekSecret('vast')).toBe('fake-vast-key-0003');

  resetVaultMemory();
  failures.read = true;
  expect(await loadSecrets(['vast'])).toEqual({ missing: [], unreadable: true });
  expect(items.has('cp.secret.vast')).toBe(true);
});

test('deleting a key removes its item and its value from memory', async () => {
  await writeSecret('ai.openai', 'sk-fake-openai-0001');
  await deleteSecret('ai.openai');
  expect(items.has('cp.secret.ai.openai')).toBe(false);
  expect(peekSecret('ai.openai')).toBeUndefined();
});

const id = 'server.studio';
const oldValue = 'fake-old-studio-0001';
const newValue = 'fake-new-studio-0002';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe.each(['withSecret', 'loadSecrets'])('%s stale reads', (mode) => {
  test.each(['delete', 'replace'])('an old read that completes after %s cannot resurrect a token', async (change) => {
    await writeSecret(id, oldValue);
    resetVaultMemory();
    const gate = deferred<string>();
    const read = jest.spyOn(keychain, 'read').mockReturnValueOnce(gate.promise);
    const used = jest.fn(() => true);
    const pending = mode === 'withSecret' ? withSecret(id, used).catch(() => false) : loadSecrets([id]);
    expect(read).toHaveBeenCalledTimes(1);
    if (change === 'delete') await deleteSecret(id);
    else await writeSecret(id, newValue);
    gate.resolve(oldValue);
    const result = await pending;
    expect(used.mock.calls.length).toBe(0);
    if (mode === 'loadSecrets') expect(result).toEqual({ missing: [], unreadable: false });
    const expected = change === 'delete' ? undefined : newValue;
    expect(peekSecret(id) === expected).toBe(true);
    const check = () => withSecret(id, (value) => value === newValue).catch(() => false);
    expect(await check()).toBe(change === 'replace');
    resetVaultMemory();
    expect(await check()).toBe(change === 'replace');
  });
});

test('a removal issued during a write wins after cold reload', async () => {
  const entered = deferred<void>();
  const finish = deferred<void>();
  jest.spyOn(keychain, 'write').mockImplementationOnce(async (name, value) => {
    entered.resolve();
    await finish.promise;
    items.set(name, value);
  });
  const writing = writeSecret(id, oldValue);
  await entered.promise;
  const removing = deleteSecret(id);
  finish.resolve();
  await Promise.all([writing, removing]);
  expect(hasSecret(id)).toBe(false);
  resetVaultMemory();
  expect(await loadSecrets([id])).toEqual({ missing: [id], unreadable: false });
});

test('a failed replacement read-back keeps the previous verified key after restart', async () => {
  await writeSecret(id, oldValue);
  jest.spyOn(keychain, 'read').mockRejectedValueOnce(new Error('Keychain locked'));
  await expect(writeSecret(id, newValue)).rejects.toThrow();
  expect(peekSecret(id) === oldValue).toBe(true);
  resetVaultMemory();
  await loadSecrets([id]);
  expect(peekSecret(id) === oldValue).toBe(true);
});

test('a stale missing result cannot remove a key saved while another item was still loading', async () => {
  const gate = deferred<null>();
  jest.spyOn(keychain, 'read').mockResolvedValueOnce(null).mockReturnValueOnce(gate.promise);
  const loaded = loadSecrets([id, 'hf']);
  await writeSecret(id, newValue);
  gate.resolve(null);
  expect(await loaded).toEqual({ missing: ['hf'], unreadable: false });
  expect(peekSecret(id) === newValue).toBe(true);
});

test('a delayed 401 cannot mark a replacement credential as rejected', async () => {
  const gate = deferred<Response>();
  jest.spyOn(globalThis, 'fetch').mockReturnValueOnce(gate.promise);
  await writeSecret('hf', oldValue);
  const index = useKeyIndexStore.getState();
  index.put('hf', {});
  const result = secretFetch('hf', 'https://example.test');
  await writeSecret('hf', newValue);
  index.put('hf', { state: 'valid' });
  gate.resolve(new Response('', { status: 401 }));
  await result;
  expect(useKeyIndexStore.getState().entries.hf?.state).toBe('valid');
});

test('cold replacement retrieves the previous indexed value before writing and restores it on a failed read-back', async () => {
  const name = secretItemName(id);
  items.set(name, oldValue);
  useKeyIndexStore.getState().put(id, { state: 'valid' });
  resetVaultMemory();
  let written = false;
  jest
    .spyOn(keychain, 'read')
    .mockImplementationOnce(async (key) => items.get(key) ?? null)
    .mockImplementationOnce(async () => {
      written = items.get(name) === newValue;
      throw new Error('Cannot verify');
    });
  await expect(writeSecret(id, newValue)).rejects.toThrow();
  expect(written).toBe(true);
  expect(useKeyIndexStore.getState().entries[id]?.state).toBe('valid');
  resetVaultMemory();
  expect((await loadSecrets([id])).missing).toEqual([]);
  expect(peekSecret(id) === oldValue).toBe(true);
});

test('cold replacement refuses to overwrite an unreadable original', async () => {
  const name = secretItemName(id);
  items.set(name, oldValue);
  useKeyIndexStore.getState().put(id, { state: 'valid' });
  resetVaultMemory();
  const write = jest.spyOn(keychain, 'write');
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(keychain, 'read').mockRejectedValueOnce(new Error('Locked ' + oldValue + newValue));
  const reason = await writeSecret(id, newValue).catch((cause: Error) => cause);
  expect(reason).toBeInstanceOf(VaultError);
  const record = JSON.stringify([String(reason), error.mock.calls, warn.mock.calls, log.mock.calls]);
  expect([oldValue, newValue].some((value) => record.includes(value))).toBe(false);
  expect(write.mock.calls).toHaveLength(0);
  expect(items.get(name) === oldValue).toBe(true);
  expect(useKeyIndexStore.getState().entries[id]?.state).toBe('valid');
});

test('a verified absence permits a first write and read-back, including after a cold reload', async () => {
  const read = jest.spyOn(keychain, 'read');
  const write = jest.spyOn(keychain, 'write');
  await writeSecret(id, newValue);
  expect(read.mock.calls.length).toBe(2);
  expect(write.mock.calls.length).toBe(1);
  expect(read.mock.invocationCallOrder[0]).toBeLessThan(write.mock.invocationCallOrder[0]);
  expect(read.mock.invocationCallOrder[1]).toBeGreaterThan(write.mock.invocationCallOrder[0]);
  resetVaultMemory();
  await loadSecrets([id]);
  expect(peekSecret(id) === newValue).toBe(true);
});
