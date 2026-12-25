import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * Runs the server confirmed it no longer has. The toast that
 * reports one fades; the outcome stays with its workflow until the user dismisses it or starts another run there.
 * Recovery only records a loss it has confirmed, never a disconnect or a slow answer, and nothing here resubmits.
 */
export interface LostRun {
  promptId: string;
  lostAt: number;
}

interface LostRunsState {
  /** At most one per workflow: the latest loss. */
  lost: Record<string, LostRun>;
  markLost: (serverId: string, workflowId: string, run: LostRun) => void;
  /** Dismissed, or another run started in that workflow. */
  clear: (serverId: string, workflowId: string) => void;
}

export const lostRunKey = (serverId: string, workflowId: string) => `${serverId}/${workflowId}`;

export const useLostRunsStore = create<LostRunsState>()(
  persist(
    (set) => ({
      lost: {},
      markLost: (serverId, workflowId, run) =>
        set((state) => ({ lost: { ...state.lost, [lostRunKey(serverId, workflowId)]: run } })),
      clear: (serverId, workflowId) =>
        set((state) => {
          const key = lostRunKey(serverId, workflowId);
          if (!(key in state.lost)) return state;
          const { [key]: _gone, ...rest } = state.lost;
          return { lost: rest };
        }),
    }),
    { name: 'lost-runs-storage', storage: createJSONStorage(() => AsyncStorage) },
  ),
);

/** Run pages on screen now, by lostRunKey (a count: the same workflow can be open twice). Not persisted. */
const onScreen = new Map<string, number>();

/**
 * Marks a workflow's Run page as on screen, where its lost run shows inline; returns the undo. Recovery then reports
 * a loss there without a toast, which would only repeat the notice.
 */
export function showLostRunsOnScreen(serverId: string, workflowId: string): () => void {
  const key = lostRunKey(serverId, workflowId);
  onScreen.set(key, (onScreen.get(key) ?? 0) + 1);
  return () => {
    const left = (onScreen.get(key) ?? 1) - 1;
    if (left > 0) onScreen.set(key, left);
    else onScreen.delete(key);
  };
}

/** Whether the workflow's Run page is on screen, so its lost run is reported inline only. */
export const isLostRunOnScreen = (serverId: string, workflowId: string) =>
  onScreen.has(lostRunKey(serverId, workflowId));

/** The workflow's confirmed lost run, until dismissed or replaced by another run. */
export function useLostRun(serverId: string | undefined, workflowId: string | undefined): LostRun | undefined {
  return useLostRunsStore((state) =>
    serverId && workflowId ? state.lost[lostRunKey(serverId, workflowId)] : undefined,
  );
}
