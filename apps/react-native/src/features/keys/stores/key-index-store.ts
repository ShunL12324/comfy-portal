import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { Server } from '@/features/server/types';
import { SERVICE_KEYS, serverSecretId, secretKind, type SecretId, type SecretKind } from '@/services/secrets/catalog';

/**
 * What the app knows about each saved key, without the key: the index the Keys page and every door render
 * from. Values live only in the keychain (services/secrets/vault.ts). A key
 * with no entry is "Not set".
 */

/** Valid: the service accepted it at the last check. Rejected: it refused it. Untested: never checked, or the service couldn't be reached. */
export type KeyState = 'valid' | 'rejected' | 'untested';

export interface KeyEntry {
  id: SecretId;
  kind: SecretKind;
  /** Enough to tell two keys apart, never enough to use one; absent for short values. */
  lastFour?: string;
  state: KeyState;
  /** The service's answer at the last check ("Civitai answered 401"), never the value. */
  detail?: string;
  /** When a check last ran. */
  checkedAt?: number;
  /** What the last good check said about the account: an email, a username, a token's role. */
  account?: string;
  /** Account credit in USD, from the last good check. Nothing refreshes it in the background. */
  credit?: number;
  addedAt: number;
  /** A variable's name as it is sent (`var.NAME`'s NAME). */
  name?: string;
  /** A variable is set on every launched server (today's behaviour, until per-environment variables). */
  sendToLaunch?: boolean;
  /** Hosts the agent's requests may carry it to; unset means the key's default (catalog.ts). */
  agentHosts?: string[];
}

export interface CheckOutcome {
  state: KeyState;
  detail?: string;
  account?: string;
  credit?: number;
}

interface KeyIndexState {
  entries: Partial<Record<SecretId, KeyEntry>>;
  /** The keychain was read and the migration ran this session; until then a key's absence means nothing. */
  ready: boolean;
  /** The keychain could not be read at startup (locked or corrupt). Nothing was wiped. */
  unreadable: boolean;
  /** A key was stored or replaced: a fresh entry, untested until `record`. */
  put: (id: SecretId, fields: Omit<KeyEntry, 'id' | 'kind' | 'addedAt' | 'state'> & { state?: KeyState }) => void;
  remove: (id: SecretId) => void;
  /** A check's outcome. A check that couldn't reach the service leaves a known verdict as it was. */
  record: (id: SecretId, outcome: CheckOutcome) => void;
  /** A service refused the key while in use (any 401 or 403): Rejected until a check or a new key says otherwise. */
  markRejected: (id: SecretId, detail?: string) => void;
  setSession: (session: Partial<Pick<KeyIndexState, 'ready' | 'unreadable'>>) => void;
}

export const useKeyIndexStore = create<KeyIndexState>()(
  persist(
    (set) => ({
      entries: {},
      ready: false,
      unreadable: false,

      put: (id, { state = 'untested', ...fields }) =>
        set(({ entries }) => ({
          entries: { ...entries, [id]: { ...fields, id, kind: secretKind(id), state, addedAt: Date.now() } },
        })),

      remove: (id) =>
        set(({ entries }) => {
          if (!entries[id]) return {};
          const next = { ...entries };
          delete next[id];
          return { entries: next };
        }),

      record: (id, outcome) =>
        set(({ entries }) => {
          const entry = entries[id];
          if (!entry) return {};
          const unreached = outcome.state === 'untested';
          return {
            entries: {
              ...entries,
              [id]: {
                ...entry,
                // Offline is not a verdict: a key that was valid or rejected stays so, with the note.
                state: unreached && entry.checkedAt ? entry.state : outcome.state,
                detail: outcome.detail,
                checkedAt: unreached ? entry.checkedAt : Date.now(),
                account: outcome.state === 'valid' ? (outcome.account ?? entry.account) : entry.account,
                credit: outcome.state === 'valid' ? outcome.credit : entry.credit,
              },
            },
          };
        }),

      markRejected: (id, detail) =>
        set(({ entries }) => {
          const entry = entries[id];
          if (!entry || (entry.state === 'rejected' && entry.detail === detail)) return {};
          return { entries: { ...entries, [id]: { ...entry, state: 'rejected', detail, checkedAt: Date.now() } } };
        }),

      setSession: (session) => set(session),
    }),
    {
      name: 'key-index',
      storage: createJSONStorage(() => AsyncStorage),
      // `ready` and `unreadable` describe this session, not the saved index.
      partialize: ({ entries }) => ({ entries }),
    },
  ),
);

export const keyEntry = (id: SecretId) => useKeyIndexStore.getState().entries[id];

/** The entry for one key, or undefined while it is not set. */
export const useKeyEntry = (id: SecretId | undefined) =>
  useKeyIndexStore((state) => (id ? state.entries[id] : undefined));

/** True once the vault has been read this session: screens wait on it before saying a key is missing. */
export const useKeysReady = () => useKeyIndexStore((state) => state.ready);

type KeyOwner = Pick<Server, 'id' | 'name' | 'tokenSlot'>;

/** Resolve from the saved connection, not from legacy items which can share a server id. */
export function listedServerTokens(entries: KeyIndexState['entries'], servers: readonly KeyOwner[]) {
  return servers.flatMap((server) => {
    const id = serverSecretId(server.id, server.tokenSlot);
    return entries[id] ? [{ id, name: server.name }] : [];
  });
}

export function rejectedServiceKeyCount(entries: KeyIndexState['entries'], servers: readonly KeyOwner[]) {
  const tokens = listedServerTokens(entries, servers);
  return [...SERVICE_KEYS, ...tokens].filter(({ id }) => entries[id]?.state === 'rejected').length;
}

export const useRejectedServiceKeyCount = (servers: readonly KeyOwner[]) =>
  useKeyIndexStore((state) => rejectedServiceKeyCount(state.entries, servers));

/** Resolves when the index has been read from storage. */
export function keyIndexHydrated(): Promise<void> {
  if (useKeyIndexStore.persist.hasHydrated()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = useKeyIndexStore.persist.onFinishHydration(() => {
      stop();
      resolve();
    });
  });
}
