import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { keychain } from '@/services/secure-store';
import type { SecretId } from './catalog';

/**
 * Where every key's value lives: one keychain item per key (`cp.secret.<id>`), this device only
 *. What the UI shows comes from the index
 * (features/keys/stores/key-index-store.ts); a value is used by name, never shown.
 *
 * Only `services/*`, feature services and the agent's sandbox read values here, through `withSecret`,
 * `secretFetch` or, where the caller can't wait, `peekSecret`. UI code can't import this module at all
 * (`tokens/no-secret-read-in-ui`); it saves, tests and removes keys through features/keys/services/keys.ts.
 *
 * Values read at startup are kept in this module's memory, never in a store, props or AsyncStorage, so the
 * agent's placeholders and the output scrub (known-secrets.ts) can work synchronously.
 */

const PREFIX = 'cp.secret.';
const cache = new Map<SecretId, string>();
let version = 0;

export const secretItemName = (id: SecretId) => PREFIX + id;

/** A key the caller needs is not set. */
export class MissingSecretError extends Error {
  constructor(readonly id: SecretId) {
    super(`No key saved for ${id}`);
  }
}

/** The keychain refused a read or didn't keep a write. */
export class VaultError extends Error {}

/** Bumped by every change, so a caller can keep work derived from the values until they change. */
export const vaultVersion = () => version;

// A read issued before a replacement or removal must never put its result back in memory. Keep
// each reader registered through the whole batch, including the time spent waiting on other keys.
const readers = new Map<SecretId, { count: number }>();
const mutations = new Map<SecretId, Promise<void>>();

function beginRead(id: SecretId) {
  const group = readers.get(id) ?? { count: 0 };
  group.count++;
  readers.set(id, group);
  const pending = mutations.get(id);
  const current = () => readers.get(id) === group;
  return {
    id,
    current,
    async read() {
      if (pending) await pending.catch(() => undefined);
      return current() ? keychain.read(secretItemName(id)) : null;
    },
    finish() {
      if (--group.count === 0 && current()) readers.delete(id);
    },
  };
}

/** Serialize only mutations to the same item. Removing a connection always follows any outstanding write. */
async function mutate(id: SecretId, operation: () => Promise<void>) {
  readers.delete(id);
  const previous = mutations.get(id);
  const task = previous ? previous.then(operation, operation) : operation();
  mutations.set(id, task);
  try {
    await task;
  } catch (error) {
    if (error instanceof VaultError) throw error;
    throw new VaultError('Couldn’t update the keychain. Unlock your device and try again.');
  } finally {
    if (mutations.get(id) === task) mutations.delete(id);
  }
}

export function writeSecret(id: SecretId, value: string, current?: () => boolean): Promise<void> {
  return storeSecret(id, value, 'replace', current);
}

/** Recover an unindexed item during migration. Read and conditionally create it in the same
 * per-item queue as explicit replacements and removals, with no intervening unlocked write. */
export function recoverSecret(id: SecretId, fallback: string, current: () => boolean): Promise<void> {
  return storeSecret(id, fallback, 'recover', current);
}

async function storeSecret(id: SecretId, value: string, mode: 'replace' | 'recover', current?: () => boolean) {
  const trimmed = value.trim();
  if (!trimmed) throw new VaultError('A key can’t be empty.');
  const name = secretItemName(id);
  await mutate(id, async () => {
    if (current && !current()) throw new VaultError('The connection changed. Reopen its settings.');
    // A cold-start replacement may have an index entry but no cached value. An unreadable
    // item is not evidence of absence: abort before overwriting it.
    const before = mode === 'recover' ? await keychain.read(name) : (cache.get(id) ?? (await keychain.read(name)));
    if (current && !current()) throw new VaultError('The connection changed. Reopen its settings.');
    if (mode === 'recover' && before !== null) {
      if (!before.trim()) throw new VaultError('The saved key could not be recovered.');
      cache.set(id, before);
      version += 1;
      return;
    }
    await keychain.write(name, trimmed);
    try {
      const stored = await keychain.read(name);
      if (stored !== trimmed) throw new VaultError('The keychain didn’t keep the key. Try again.');
      if (current && !current()) throw new VaultError('The connection changed. Reopen its settings.');
    } catch (error) {
      // A successful write followed by a failed verification may already have changed the item on disk.
      // Only restore a known prior value. Never remove unknown data on an unreadable device.
      if (before !== null) await keychain.write(name, before);
      else await keychain.remove(name);
      throw error;
    }
    cache.set(id, trimmed);
    version += 1;
  });
}

export async function deleteSecret(id: SecretId): Promise<void> {
  await mutate(id, async () => {
    await keychain.remove(secretItemName(id));
    cache.delete(id);
    version += 1;
  });
}

/** A locked keychain reports unreadable and preserves existing entries. Superseded results do nothing. */
export async function loadSecrets(ids: readonly SecretId[]): Promise<{ missing: SecretId[]; unreadable: boolean }> {
  const missing: SecretId[] = [];
  let unreadable = false;
  const batch = ids.map(beginRead);
  try {
    const results = await Promise.allSettled(batch.map((request) => request.read()));
    for (const [index, result] of results.entries()) {
      const request = batch[index];
      if (!request.current()) continue;
      if (result.status === 'rejected') unreadable = true;
      else if (result.value) cache.set(request.id, result.value);
      else missing.push(request.id);
    }
    version += 1;
    return { missing, unreadable };
  } finally {
    for (const request of batch) request.finish();
  }
}

/** Whether a value is in memory for `id`. */
export const hasSecret = (id: SecretId) => cache.has(id);

/**
 * The value, for service code that must answer synchronously (the agent's placeholders, a URL a client
 * builds). Prefer `withSecret`. Never for display.
 */
export const peekSecret = (id: SecretId): string | undefined => cache.get(id);

/** Every value in memory with its id, for the agent's scrub and Sentry's (known-secrets.ts). */
export const secretEntries = (): [SecretId, string][] => [...cache.entries()];

/**
 * Runs `run` with the key's value. Throws `MissingSecretError` when none is saved. The value goes no further
 * than `run`: return what the caller needs, not the value.
 */
export async function withSecret<T>(id: SecretId, run: (value: string) => T | Promise<T>): Promise<T> {
  const saved = cache.get(id);
  if (saved && !mutations.has(id)) return run(saved);
  const request = beginRead(id);
  try {
    const value = await request.read().catch(() => {
      throw new VaultError('The keychain can’t be read right now.');
    });
    if (!request.current()) throw new VaultError('This key changed. Try again.');
    if (!value) throw new MissingSecretError(id);
    cache.set(id, value);
    version += 1;
    return run(value);
  } finally {
    request.finish();
  }
}

/**
 * A request with the key as its Authorization header. A 401 or 403 marks the key Rejected in the index
 * (§5.2: state updates itself); the caller still gets the response.
 */
export function secretFetch(
  id: SecretId,
  url: string,
  init: RequestInit = {},
  { scheme = 'Bearer' }: { scheme?: string } = {},
): Promise<Response> {
  const original = useKeyIndexStore.getState().entries[id];
  return withSecret(id, async (value) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `${scheme} ${value}`);
    const response = await fetch(url, { ...init, headers });
    if (
      (response.status === 401 || response.status === 403) &&
      original &&
      useKeyIndexStore.getState().entries[id] === original
    )
      useKeyIndexStore.getState().markRejected(id, `${new URL(url).host} answered ${response.status}`);
    return response;
  });
}

/** Forget every value in memory (tests). */
export function resetVaultMemory() {
  readers.clear();
  cache.clear();
  version += 1;
}
