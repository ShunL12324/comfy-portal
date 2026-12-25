import { useKeysReady } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { syncWorkflows } from '@/features/workflow/services/sync-workflows';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { WorkflowSyncState } from '@/features/workflow/utils/server-workflow-view';
import { showToast } from '@/utils/toast';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react';

const stores = [useServersStore, useWorkflowStore] as const;
const restored = () => stores.every((store) => store.persist.hasHydrated());
const subscribe = (notify: () => void) => {
  const stop = stores.flatMap((store) => [store.persist.onHydrate(notify), store.persist.onFinishHydration(notify)]);
  return () => stop.forEach((unsubscribe) => unsubscribe());
};

type Reason = 'enter' | 'pull' | 'retry' | 'restore';

/** The list can refresh independently of connection checks. Only explicit Retry reports a connection result. */
export function useWorkflowLibrarySync(server?: Server) {
  const hydrated = useSyncExternalStore(subscribe, restored, () => false);
  const keysReady = useKeysReady();
  const ready = hydrated && keysReady;
  const [syncState, setSyncState] = useState<WorkflowSyncState>('checking');
  const [activity, setActivity] = useState<Reason>();
  const restoring = useRef(false);
  const latest = useRef(0);
  const pending = useRef<Promise<void> | null>(null);
  const { id, host, port, token, tokenSlot, useSSL } = server ?? {};
  // A status or name change should not fetch the whole directory again.
  const endpoint = useMemo(
    () => ({ id, host, port, token, tokenSlot, useSSL }),
    [id, host, port, token, tokenSlot, useSSL],
  );

  const read = useCallback(
    (reason: Reason) => {
      const store = useServersStore.getState();
      const connection = store.servers.find((item) => item.id === id);
      if (!ready || !connection) return Promise.resolve();
      const previous = pending.current;
      if (previous && reason === 'pull') return previous;
      const request = ++latest.current;
      const current = () => useServersStore.getState().servers.find((item) => item.id === connection.id);
      const live = () => request === latest.current && sameConnection(connection, current());
      setActivity(reason);
      setSyncState('checking');
      const task = (async () => {
        try {
          if (reason === 'retry') {
            await store.observeServer(connection.id);
            if (!live()) return;
            const checked = current()!;
            if (checked.status !== 'online') {
              showToast.error(`Still can’t reach ${checked.name}`, 'Check the address and that ComfyUI is running.');
              setSyncState('error');
              return;
            }
            showToast.success(`Connected to ${checked.name}`);
          }
          // If a hidden filename was already skipped by a running sync, it needs a new listing.
          if (previous && (reason === 'restore' || reason === 'retry')) await previous;
          if (!live()) return;
          const result = await syncWorkflows(connection.id);
          if (live()) setSyncState(result.state);
        } catch {
          if (live()) setSyncState('error');
        } finally {
          if (request === latest.current) {
            pending.current = null;
            setActivity(undefined);
          }
        }
      })();
      pending.current = task;
      return task;
    },
    [id, ready],
  );

  useFocusEffect(
    useCallback(() => {
      if (!ready || !id) return;
      // Direct links bypass the Servers page and start with an unobserved, offline connection.
      const store = useServersStore.getState();
      if (store.servers.find((item) => item.id === id)?.status === 'offline') void store.observeServer(id);
    }, [id, ready]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!ready || !endpoint.id) return;
      void read('enter');
      return () => {
        latest.current += 1;
        pending.current = null;
      };
    }, [ready, endpoint, read]),
  );

  return {
    hydrated,
    syncState,
    refreshing: activity === 'pull',
    checking: activity === 'retry',
    retry: () => read('retry'),
    refresh: () => read('pull'),
    reread: () => read('enter'),
    restore: async (filename?: string) => {
      const current = () => useServersStore.getState().servers.find((item) => item.id === id);
      if (!id || !sameConnection(server, current()) || restoring.current) return;
      restoring.current = true;
      try {
        await useWorkflowStore.getState().restoreHiddenServerWorkflow(id, filename);
        if (!sameConnection(server, current())) return;
        showToast.success(
          filename ? 'Workflow restored' : 'Hidden workflows restored',
          'The list will update when the server responds.',
        );
        void read('restore');
      } catch {
        showToast.error('Couldn’t show hidden workflows', 'Try again.');
      } finally {
        restoring.current = false;
      }
    },
  };
}
