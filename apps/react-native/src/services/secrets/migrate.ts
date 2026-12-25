import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { keyEntry, useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { secureStorage } from '@/services/secure-store';
import { aiSecretId, lastFour, serverSecretId, variableSecretId, type SecretId } from './catalog';
import { hasSecret, loadSecrets, peekSecret, recoverSecret } from './vault';
import { forgetLegacyServerToken, legacyServerToken } from './legacy-server-tokens';

/**
 * Moves the keys saved before the vault into it. Runs at every start and does
 * nothing once there is nothing left to move. An old copy is dropped only after the vault has read its value
 * back; any failure keeps it for the next start. A key the vault already holds is never overwritten by an old
 * copy: it was moved earlier, or replaced since.
 */

/** The one keychain item every cloud key and variable shared before the vault (features/cloud credentials store). */
export const LEGACY_CLOUD_ITEM = 'cloud-credentials';

interface LegacyCloudState {
  vastApiKey?: unknown;
  runpodApiKey?: unknown;
  civitaiApiKey?: unknown;
  huggingFaceToken?: unknown;
  launchVariables?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Moves `value` into the vault under `id` with a fresh, untested index entry, unless the vault holds one already. */
async function move(
  id: SecretId,
  value: string,
  fields: { name?: string; sendToLaunch?: boolean } = {},
  current: () => boolean = () => true,
) {
  const entry = keyEntry(id);
  if (entry) {
    // A cold or locked keychain is not an empty keychain. Never replace an indexed
    // value with its older plaintext copy, even after a failed startup read.
    if (!hasSecret(id)) await loadSecrets([id]);
    if (!hasSecret(id) || keyEntry(id) !== entry) throw new Error('Saved key is unavailable. Retry migration later.');
    return;
  }
  // The index may have been lost after the device saved a more recent credential.
  // Rebuild the entry from what the keychain actually retained, never from the draft.
  await recoverSecret(id, value, () => current() && !keyEntry(id));
  const saved = peekSecret(id);
  if (!saved || !current()) throw new Error('The saved key changed during migration.');
  if (!keyEntry(id)) await useKeyIndexStore.getState().put(id, { ...fields, lastFour: lastFour(saved) });
}

/** Cloud keys and server variables: one keychain item each, then the shared item goes. */
export async function migrateCloudCredentials(): Promise<'none' | 'moved' | 'kept'> {
  const raw = await secureStorage.getItem(LEGACY_CLOUD_ITEM);
  if (!raw) return 'none';
  let state: LegacyCloudState | undefined;
  try {
    state = JSON.parse(raw)?.state;
  } catch {
    // Unreadable, and so unmovable: kept as it is rather than deleted.
    return 'kept';
  }
  if (!state || typeof state !== 'object') return 'kept';
  const moves: [SecretId, string, { name?: string; sendToLaunch?: boolean }?][] = [
    ['vast', text(state.vastApiKey)],
    ['runpod', text(state.runpodApiKey)],
    ['civitai', text(state.civitaiApiKey)],
    ['hf', text(state.huggingFaceToken)],
    ...(Array.isArray(state.launchVariables) ? state.launchVariables : []).flatMap(
      (variable: { name?: unknown; value?: unknown }): [SecretId, string, { name: string; sendToLaunch: boolean }][] =>
        text(variable?.name) && text(variable?.value)
          ? [
              [
                variableSecretId(text(variable.name)),
                text(variable.value),
                { name: text(variable.name), sendToLaunch: true },
              ],
            ]
          : [],
    ),
  ];
  let failed = false;
  for (const [id, value, fields] of moves) {
    if (!value) continue;
    try {
      await move(id, value, fields);
    } catch {
      failed = true;
    }
  }
  if (failed) return 'kept';
  await secureStorage.removeItem(LEGACY_CLOUD_ITEM);
  return 'moved';
}

/**
 * The AI provider's key, from plaintext AsyncStorage (`ai-assistant-storage`) into `ai.<type>`. The persisted
 * provider loses its `apiKey` only after the vault holds it.
 */
export async function migrateAIKey(): Promise<'none' | 'moved'> {
  const provider = useAIAssistantStore.getState().provider;
  const legacy = text(provider?.apiKey);
  if (!provider || !legacy) return 'none';
  await move(aiSecretId(provider.type), legacy);
  useAIAssistantStore.getState().updateProvider({ apiKey: undefined });
  return 'moved';
}

/** Migrate only original disk records, never a credential that a client was using in memory. */
export async function migrateServerTokens(): Promise<'none' | 'moved' | 'kept'> {
  const servers = useServersStore.getState().servers.filter(legacyServerToken);
  if (!servers.length) return 'none';
  for (const server of servers) {
    try {
      const id = serverSecretId(server.id, server.tokenSlot);
      const current = () => useServersStore.getState().servers.find((item) => item.id === server.id);
      const live = current();
      const legacy = live && legacyServerToken(live);
      if (!legacy) continue;
      await move(id, legacy, {}, () => {
        const owner = current();
        return !!owner && legacyServerToken(owner) === legacy;
      });
      const latest = current();
      if (!latest || latest.tokenSlot !== server.tokenSlot) useKeyIndexStore.getState().remove(id);
      else forgetLegacyServerToken(server.id);
    } catch {
      // Keep the copy for Retry only while the original connection is still present.
    }
  }
  // Persist the list without the successfully migrated copies. Any pending copy survives a retry.
  await useServersStore.setState({});
  return useServersStore.getState().servers.some(legacyServerToken) ? 'kept' : 'moved';
}

/** Puts each server's token from the vault on its connection in memory, where the clients read it. */
export function injectServerTokens() {
  const { servers } = useServersStore.getState();
  let changed = false;
  const updated = servers.map((server) => {
    const token = peekSecret(serverSecretId(server.id, server.tokenSlot));
    if (!token || token === server.token) return server;
    forgetLegacyServerToken(server.id);
    changed = true;
    return { ...server, token };
  });
  if (changed) {
    // A startup list write failure must not undo the keychain's verified value.
    void Promise.resolve(useServersStore.setState({ servers: updated })).catch(() => undefined);
  }
}
