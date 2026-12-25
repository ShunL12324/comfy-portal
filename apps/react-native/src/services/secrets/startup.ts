import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { keyIndexHydrated, useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import type { SecretId } from './catalog';
import { injectServerTokens, migrateAIKey, migrateCloudCredentials, migrateServerTokens } from './migrate';
import { loadSecrets } from './vault';

interface Persisted {
  persist: { hasHydrated: () => boolean; onFinishHydration: (listener: () => void) => () => void };
}

function hydrated(store: Persisted): Promise<void> {
  if (store.persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = store.persist.onFinishHydration(() => {
      stop();
      resolve();
    });
  });
}

let started: Promise<void> | undefined;

async function start() {
  let unreadable = false;
  try {
    await keyIndexHydrated();
    const index = useKeyIndexStore.getState();
    const loaded = await loadSecrets(Object.keys(index.entries) as SecretId[]);
    unreadable = loaded.unreadable;
    // The keychain has no such item: a phone restored from a backup, where keys stay behind (decision 9.2).
    for (const id of loaded.missing) index.remove(id);
    await Promise.all([hydrated(useAIAssistantStore), hydrated(useServersStore)]);
    // Each step keeps its old copies when it fails, and runs again at the next start.
    await migrateCloudCredentials().catch(() => undefined);
    await migrateAIKey().catch(() => undefined);
    // Pending legacy tokens can exist without a key-index entry. A locked read
    // must still offer Retry, even when the indexed batch had nothing to load.
    const migrating = await migrateServerTokens().catch(() => 'kept');
    unreadable = unreadable || migrating === 'kept';
    injectServerTokens();
  } catch {
    unreadable = true;
  } finally {
    useKeyIndexStore.getState().setSession({ ready: true, unreadable });
  }
}

/** Reads the vault and moves older keys into it, once per session. Safe to call again: it returns the same run. */
export function startSecrets(): Promise<void> {
  started ??= start();
  return started;
}

/** Resolves once the keys are in memory and the migration has run. */
export const secretsReady = startSecrets;

/** After "the keychain can't be read": reads it again. Nothing is removed while it stays unreadable. */
export async function retrySecrets(): Promise<boolean> {
  const loaded = await loadSecrets(Object.keys(useKeyIndexStore.getState().entries) as SecretId[]);
  let unreadable = loaded.unreadable;
  if (!unreadable) {
    for (const id of loaded.missing) useKeyIndexStore.getState().remove(id);
    const migrating = await migrateServerTokens().catch(() => 'kept');
    unreadable = migrating === 'kept';
    injectServerTokens();
  }
  useKeyIndexStore.getState().setSession({ unreadable });
  return !unreadable;
}
