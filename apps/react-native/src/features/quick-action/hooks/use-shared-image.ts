import { useKeysReady } from '@/features/keys/stores/key-index-store';
import {
  hasSharedImageTarget,
  sameShortcut,
  stageSharedImage,
  stageChosenImage,
  invalidateDelivery,
  type Destination,
} from '@/features/quick-action/services/shared-image';
import { useQuickActionStore } from '@/features/quick-action/stores/quick-action-store';
import {
  classifyFile,
  closeFile,
  incomingFile,
  receiveFile,
  subscribeFiles,
  type IncomingFile,
} from '../services/incoming-file';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useIncomingShare } from '@/hooks/use-incoming-share';
import { runStorageMigrations } from '@/services/storage-migration';
import { showToast } from '@/utils/toast';
import { useNavigationContainerRef } from 'expo-router';
import { CommonActions, StackActions } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

const stores = [useQuickActionStore, useServersStore, useWorkflowStore] as const;
const hydrated = () => stores.every((store) => store.persist.hasHydrated());
const subscribe = (notify: () => void) => {
  const stop = stores.flatMap((store) => [store.persist.onHydrate(notify), store.persist.onFinishHydration(notify)]);
  return () => stop.forEach((unsubscribe) => unsubscribe());
};

/**
 * A share opens the exact server and workflow above Studio. Back visits that
 * library first. Repeated shares replace earlier runs without changing the selected connection.
 */
function sharedRun({ serverId, workflowId, targetNodeId }: Destination, sharedImageId: string) {
  return CommonActions.reset({
    index: 1,
    routes: [
      { name: 'index' },
      {
        name: 'workflow/[serverId]',
        params: { serverId },
        state: {
          index: 1,
          routes: [
            { name: 'index', params: { serverId } },
            {
              name: 'run/[workflowId]',
              params: { serverId, workflowId, targetNodeId, sharedImageId },
            },
          ],
        },
      },
    ],
  });
}

/** Accept a single shared image after the navigator and all saved targets are ready. */
export function useSharedImage(ready: boolean) {
  const navigation = useNavigationContainerRef();
  const subscribeReady = useCallback((notify: () => void) => navigation.addListener('ready', notify), [navigation]);
  const mounted = useSyncExternalStore(subscribeReady, navigation.isReady, () => false);
  const restored = useSyncExternalStore(subscribe, hydrated, () => false);
  const keysReady = useKeysReady();
  const { resolvedSharedPayloads, clearSharedPayloads, isResolving } = useIncomingShare();
  const payload = resolvedSharedPayloads[0];
  const incoming = useSyncExternalStore(subscribeFiles, incomingFile, () => undefined);
  // Clearing the native payload doesn't clear expo-sharing's last resolved object.
  const handled = useRef<typeof payload | null>(null);

  useEffect(() => {
    if (!payload || isResolving || handled.current === payload) return;
    if (!ready || !mounted || !restored || !keysReady) return;

    const file = classifyFile(payload);
    const old = incomingFile();
    if (old) closeFile(old);
    invalidateDelivery();
    if (file.kind !== 'image') {
      handled.current = payload;
      receiveFile(file);
      clearSharedPayloads();
      return;
    }
    let cancelled = false;
    const open = async () => {
      const initial = useQuickActionStore.getState().actions[0];
      // An older installation may still be migrating its bindings into this restored store.
      if (initial && !hasSharedImageTarget(initial)) await runStorageMigrations().catch(() => undefined);
      if (cancelled || handled.current === payload || !hydrated() || !navigation.isReady()) return;
      handled.current = payload;
      try {
        const action = useQuickActionStore.getState().actions[0];
        if (!action || !sameShortcut(action, initial) || !hasSharedImageTarget(action)) {
          receiveFile(file, !!initial);
        } else {
          navigation.dispatch(sharedRun(action, stageSharedImage(action, file.uri)));
        }
      } catch {
        showToast.error('Could not open shared image', 'Share it again from Photos.');
      } finally {
        clearSharedPayloads();
      }
    };
    void open();
    return () => {
      cancelled = true;
    };
  }, [payload, isResolving, ready, mounted, restored, keysReady, navigation, clearSharedPayloads]);

  if (!ready || !mounted || !keysReady || !restored || !incoming) return;
  return {
    file: incoming,
    open(target: Destination) {
      if (
        incomingFile() !== incoming ||
        !navigation.isReady() ||
        incoming.kind !== 'image' ||
        (incoming.source && !incoming.source())
      )
        return false;
      const id = stageChosenImage(target, incoming.uri, incoming.source ?? (() => true));
      try {
        if (incoming.source)
          navigation.dispatch(
            StackActions.push('workflow/[serverId]', {
              serverId: target.serverId,
              screen: 'run/[workflowId]',
              params: { ...target, sharedImageId: id },
            }),
          );
        else navigation.dispatch(sharedRun(target, id));
        closeFile(incoming);
        return true;
      } catch {
        invalidateDelivery();
        return false;
      }
    },
  };
}
export type IncomingRequest = { file: IncomingFile; open: (target: Destination) => boolean };
