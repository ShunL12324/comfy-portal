import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import type { SecretId } from '@/services/secrets/catalog';
import { resetVaultMemory, writeSecret } from '@/services/secrets/vault';
import { failures, items } from './fake-keychain';

/** Empties the fake keychain, the vault's memory and the index. */
export function resetKeys() {
  items.clear();
  failures.read = failures.write = failures.keep = false;
  resetVaultMemory();
  useKeyIndexStore.setState({ entries: {}, ready: true, unreadable: false });
}

/** Saves fake keys as the key sheet would: into the keychain, the vault's memory and the index. */
export async function seedKeys(
  keys: Partial<Record<SecretId, string>>,
  fields: Partial<Record<SecretId, { name?: string; sendToLaunch?: boolean }>> = {},
) {
  for (const [id, value] of Object.entries(keys) as [SecretId, string][]) {
    await writeSecret(id, value);
    useKeyIndexStore.getState().put(id, { ...fields[id] });
  }
}
