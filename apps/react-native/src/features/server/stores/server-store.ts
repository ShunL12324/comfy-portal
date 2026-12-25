import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { Server } from '@/features/server/types';
import {
  SyncModelsOptions,
  checkMultipleServers,
  checkServerStatus,
  syncServerModels,
} from '@/features/server/utils/server-sync';
import { libraryStorage, useLibraryRead } from '@/features/workflow/stores/library-storage';
import { generateUUID } from '@/utils/uuid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sameConnection, sameServerAddress } from '../utils/connection-identity';
import { fetchServerMetrics } from '../services/server-metrics';
import { schemeFailed, seedScheme } from '@/services/server-scheme';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { serverSecretId } from '@/services/secrets/catalog';
import { deleteSecret } from '@/services/secrets/vault';
import {
  forgetLegacyServerToken,
  legacyServerToken,
  restoreLegacyServerTokens,
} from '@/services/secrets/legacy-server-tokens';

/** Revoke the old slot even if a keychain write to it is still in progress. */
function forgetServerToken(server: Server) {
  forgetLegacyServerToken(server.id);
  const tokenId = serverSecretId(server.id, server.tokenSlot);
  useKeyIndexStore.getState().remove(tokenId);
  return deleteSecret(tokenId).catch(() => undefined);
}

/**
 * How long a model catalogue is considered fresh. Short, because the thing that
 * invalidates it is the user downloading a model onto their own server and then
 * immediately opening a workflow that uses it.
 */
export const MODEL_CACHE_MAX_AGE = 5 * 60 * 1000;

/**
 * In-flight model syncs, keyed by server + scope. Several pickers mount at once
 * on a workflow page and would otherwise each kick off their own scan.
 * Module-level rather than store state: it's coordination, not data, and it
 * must never be persisted.
 */
type InFlight<T = void> = { connection: Server; task: Promise<T> };
const inFlightModelSyncs = new Map<string, InFlight<boolean>>();
const inFlightObservations = new Map<string, InFlight & { signal?: AbortSignal }>();

type NewServer = Omit<Server, 'id' | 'status' | 'latency' | 'models' | 'lastModelSync' | 'tokenSlot'>;

interface ServersState {
  servers: Server[];
  loading: boolean;
  /** Returns the id of the newly created server. */
  addServer: (server: NewServer) => string;
  saveConnection: (server: Omit<NewServer, 'token'>) => Promise<string>;
  removeServer: (id: string) => Promise<boolean>;
  updateServer: (
    id: string,
    updates: Partial<Omit<Server, 'id' | 'status' | 'latency' | 'models' | 'lastModelSync' | 'tokenSlot'>>,
  ) => Promise<boolean>;
  refreshServers: () => Promise<void>;
  refreshServer: (id: string) => Promise<void>;
  observeServer: (id: string, signal?: AbortSignal) => Promise<void>;
  /** Rescan a server's models now. Concurrent calls with the same scope share one scan. */
  syncModels: (id: string, options?: SyncModelsOptions) => Promise<boolean>;
  /** Rescan only if the cached catalogue is older than `maxAge`. */
  ensureModelsFresh: (id: string, maxAge?: number) => Promise<void>;
}

/**
 * Connections no longer choose a scheme; `Auto` probes for it. A legacy
 * `Always`/`Never` choice is handed to the scheme cache first, so the
 * migrated connection keeps connecting exactly as before.
 */
export function toAutoScheme<T extends Pick<Server, 'host' | 'port' | 'useSSL'>>(server: T): T {
  if (server.useSSL === 'Auto') return server;
  void seedScheme(server.host, server.port, server.useSSL === 'Always' ? 'https' : 'http');
  return { ...server, useSSL: 'Auto' };
}

function newConnection(server: NewServer): Server {
  return { ...server, id: generateUUID(), status: 'offline' };
}

export const useServersStore = create<ServersState>()(
  persist(
    (set, get) => ({
      servers: [],
      loading: false,

      addServer: (server) => {
        const item = newConnection(server);
        set((state) => ({ servers: [...state.servers, item] }));
        return item.id;
      },
      saveConnection: async (server) => {
        if (useLibraryRead.getState().connections !== 'ready') throw new Error('Connections are unavailable.');
        const item = newConnection(server);
        try {
          await set((state) => ({ servers: [...state.servers, item] }));
        } catch (reason) {
          await set((state) => ({ servers: state.servers.filter((s) => s.id !== item.id) }));
          throw reason;
        }
        if (
          !sameConnection(
            get().servers.find((s) => s.id === item.id),
            item,
          )
        )
          throw new Error('Connection changed.');
        return item.id;
      },

      removeServer: async (id) => {
        const original = get().servers;
        const index = original.findIndex((server) => server.id === id);
        if (index < 0 || useLibraryRead.getState().connections !== 'ready') return false;
        const removed = original[index];
        // Invalidate destination checks immediately, but do not revoke its credential until
        // both stores have answered. Transcripts and downloaded media keep their source IDs.
        try {
          await set({ servers: original.filter((server) => server.id !== id) });
          await useWorkflowStore.getState().detachServer(id);
        } catch {
          const servers = [...get().servers];
          if (!servers.some((server) => server.id === id)) {
            servers.splice(index, 0, removed);
            try {
              await set({ servers });
            } catch {
              /* keep the last known valid library available */
            }
          }
          return false;
        }
        await forgetServerToken(removed);
        return true;
      },

      updateServer: async (id, updates) => {
        const original = get().servers.find((item) => item.id === id);
        if (!original) return false;
        const next: Server = { ...original, ...updates, tokenSlot: original.tokenSlot };
        const moved = !sameServerAddress(original, next);
        const applyingToken = 'token' in updates && Object.keys(updates).length === 1;
        if (applyingToken) forgetLegacyServerToken(id);
        if (moved) {
          // A destination is a new owner, even if both addresses used no token, or the user
          // later changes A → B → A. Never carry a credential from an address edit.
          next.token = undefined;
          next.tokenSlot = generateUUID();
          if (!next.tokenSlot || next.tokenSlot === original.tokenSlot) return false;
        }
        if (!sameConnection(original, next)) {
          next.status = 'offline';
          next.latency = undefined;
          next.metrics = undefined;
          next.CPEEnable = undefined;
          next.models = undefined;
          next.lastModelSync = undefined;
          next.gpuName = undefined;
          next.gpuNames = undefined;
        }
        const replace = (server: Server) =>
          set((state) => ({ servers: state.servers.map((item) => (item.id === id ? server : item)) }));
        try {
          // The persist middleware returns the write promise. The old key is still usable if
          // that write fails. No request may reuse it at the proposed new destination.
          await replace(next);
        } catch {
          if (applyingToken) {
            // keys.ts already committed this replacement or removal to the keychain.
            // Retry flushing the current list (including any later edits), never the old token.
            try {
              await set({});
            } catch {
              // The vault remains authoritative even if the list is still unwritable.
            }
            return sameConnection(
              get().servers.find((item) => item.id === id),
              next,
            );
          }
          const live = get().servers.find((item) => item.id === id);
          if (live && sameConnection(live, next) && live.name === next.name) {
            try {
              await replace(original);
            } catch {
              // The in-memory rollback ran before storage was attempted.
            }
          }
          return false;
        }
        if (moved) await forgetServerToken(original);
        const saved = get().servers.find((item) => item.id === id);
        return !!saved && saved.tokenSlot === next.tokenSlot && saved.name === next.name;
      },

      refreshServers: async () => {
        set({ loading: true });
        try {
          // update all servers to refreshing state
          set((state) => ({
            servers: state.servers.map((server) => ({
              ...server,
              status: 'refreshing',
            })),
          }));
          const servers = get().servers;
          const results = await checkMultipleServers(servers);
          const original = new Map(servers.map((server) => [server.id, server]));
          set((state) => ({
            servers: state.servers.map((server) => {
              const result = results.find((r) => r.id === server.id);
              if (result && sameConnection(original.get(server.id), server)) {
                return {
                  ...server,
                  status: result.status,
                  latency: result.latency,
                  metrics: result.metrics,
                  CPEEnable: result.CPEEnable,
                  gpuName: result.gpuName ?? server.gpuName,
                  gpuNames: result.gpuNames ?? (result.gpuName ? [result.gpuName] : server.gpuNames),
                  ...(result.status === 'offline' && { CPEEnable: undefined }),
                };
              }
              return server;
            }),
          }));

          // An explicit refresh is the user asking us to re-check everything,
          // preview images included.
          await Promise.all(
            results
              .filter(
                (result) =>
                  result.status === 'online' &&
                  sameConnection(
                    original.get(result.id),
                    get().servers.find((s) => s.id === result.id),
                  ),
              )
              .map((result) => get().syncModels(result.id, { refreshPreviews: true })),
          );
        } catch {
          // A later refresh can retry the failed reads.
        } finally {
          set({ loading: false });
        }
      },

      refreshServer: async (id) => {
        const server = get().servers.find((s) => s.id === id);
        if (!server) return;

        try {
          // update the target server status to refreshing
          set((state) => ({
            servers: state.servers.map((s) => (s.id === id ? { ...s, status: 'refreshing' } : s)),
          }));
          const result = await checkServerStatus(server);
          if (
            !sameConnection(
              server,
              get().servers.find((s) => s.id === id),
            )
          )
            return;
          set((state) => ({
            servers: state.servers.map((s) =>
              s.id === id
                ? {
                    ...s,
                    status: result.status,
                    latency: result.latency,
                    metrics: result.metrics,
                    CPEEnable: result.CPEEnable,
                    gpuName: result.gpuName ?? s.gpuName,
                    gpuNames: result.gpuNames ?? (result.gpuName ? [result.gpuName] : s.gpuNames),
                    ...(result.status === 'offline' && { CPEEnable: undefined }),
                  }
                : s,
            ),
          }));

          if (result.status === 'online') {
            await get().syncModels(id, { refreshPreviews: true });
          }
        } catch (error) {
          if (
            !sameConnection(
              server,
              get().servers.find((s) => s.id === id),
            )
          )
            return;
          // Ordinary offline results are handled above. Surface a failed refresh to the list
          // and make sure a failed check cannot leave a connection spinning indefinitely.
          set((state) => ({
            servers: state.servers.map((s) =>
              s.id === id && s.status === 'refreshing'
                ? { ...s, status: 'offline', latency: undefined, metrics: undefined }
                : s,
            ),
          }));
          throw error;
        }
      },

      observeServer: (id, signal) => {
        const connection = get().servers.find((server) => server.id === id);
        if (!connection) return Promise.resolve();
        const existing = inFlightObservations.get(id);
        if (existing && !existing.signal?.aborted && sameConnection(existing.connection, connection))
          return existing.task;
        const current = () =>
          !signal?.aborted &&
          sameConnection(
            connection,
            get().servers.find((item) => item.id === id),
          );
        const task = fetchServerMetrics(connection, signal)
          .then(
            (metrics) => {
              if (!current()) return;
              set((state) => ({
                servers: state.servers.map((server) =>
                  server.id === id
                    ? {
                        ...server,
                        status: 'online',
                        latency: metrics.latencyMs,
                        metrics,
                        gpuName: metrics.gpuNames?.[0] ?? server.gpuName,
                        gpuNames: metrics.gpuNames ?? server.gpuNames,
                      }
                    : server,
                ),
              }));
            },
            () => {
              if (!current()) return;
              if (connection.useSSL === 'Auto') schemeFailed(connection.host, connection.port);
              set((state) => ({
                servers: state.servers.map((server) =>
                  server.id === id
                    ? {
                        ...server,
                        status: 'offline',
                        latency: undefined,
                        metrics: undefined,
                      }
                    : server,
                ),
              }));
            },
          )
          .finally(() => {
            if (inFlightObservations.get(id)?.task === task) inFlightObservations.delete(id);
          });
        inFlightObservations.set(id, { connection, task, signal });
        return task;
      },

      syncModels: async (id, options = {}) => {
        const scope = (options.folders ?? []).slice().sort().join(',');
        const key = `${id}|${scope}|${options.refreshPreviews ? 'previews' : ''}`;
        const server = get().servers.find((s) => s.id === id);
        if (!server) return false;
        const existing = inFlightModelSyncs.get(key);
        if (existing && sameConnection(existing.connection, server)) return existing.task;

        const run = (async () => {
          const current = () =>
            sameConnection(
              server,
              get().servers.find((s) => s.id === id),
            );
          const scans = await syncServerModels(server, options, current);
          if (!scans?.length || !current()) return false;
          const replaced = new Set(scans.filter((scan) => scan.models !== null).map((scan) => scan.folder));
          if (!replaced.size) return false;
          const complete = scans.every((scan) => scan.models !== null);
          const incoming = scans.flatMap((scan) => scan.models ?? []);
          // Start from the live list. A different picker may have updated one
          // of the folders we did not read (or could not read) while we waited.
          set((state) => ({
            servers: state.servers.map((s) => {
              if (s.id !== id) return s;
              const kept = (s.models ?? []).filter((model) => !replaced.has(model.type));
              return { ...s, models: [...kept, ...incoming], lastModelSync: complete ? Date.now() : s.lastModelSync };
            }),
          }));
          return complete;
        })().finally(() => {
          if (inFlightModelSyncs.get(key)?.task === run) inFlightModelSyncs.delete(key);
        });

        inFlightModelSyncs.set(key, { connection: server, task: run });
        return run;
      },

      ensureModelsFresh: async (id, maxAge = MODEL_CACHE_MAX_AGE) => {
        const server = get().servers.find((s) => s.id === id);
        if (!server) return;
        if (server.lastModelSync && Date.now() - server.lastModelSync < maxAge) return;
        await get().syncModels(id);
      },
    }),
    {
      name: 'servers-storage',
      ...libraryStorage<ServersState, { servers: Omit<Server, 'status'>[]; addressFormat?: number }>('connections'),
      // Runtime credentials never go to AsyncStorage. Only preserve a copy that was
      // already present on disk at hydration, until it can be moved to the vault.
      partialize: (state) => ({
        addressFormat: 1,
        servers: state.servers.map(
          ({ status, latency, metrics, models, lastModelSync, CPEEnable, token, ...connection }) => {
            const legacy = legacyServerToken(connection);
            return legacy ? { ...connection, token: legacy } : connection;
          },
        ),
      }),
      merge: (saved, current) => {
        if (saved !== undefined && !Array.isArray((saved as ServersState).servers)) {
          throw new Error('Cannot read saved connections');
        }
        const data = saved as { servers?: Server[]; addressFormat?: number } | undefined;
        const records = data?.servers ?? [];
        // The pre-Studio app migrated its old SSL switch into the probe cache. New
        // explicit https:// addresses keep their transport constraint across launches.
        const connections = data?.addressFormat === 1 ? records : records.map(toAutoScheme);
        restoreLegacyServerTokens(connections);
        return {
          ...current,
          loading: false,
          servers: connections.map((server) => ({
            ...server,
            token: undefined,
            status: 'offline' as const,
            latency: undefined,
            metrics: undefined,
            models: undefined,
            lastModelSync: undefined,
            CPEEnable: undefined,
          })),
        };
      },
    },
  ),
);
