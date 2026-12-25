import { useEffect, useId } from 'react';
import type { HistoryRun } from '../utils/run-history';

type Destination = { serverId: string; workflowId: string; show: (run: HistoryRun) => void };
const targets = new Map<string, Destination>();

/** History is presented by the native stack above Run. Return to exactly that mounted screen,
 * preserving its editor, scroll position and draft. No local file URLs are passed in navigation. */
export function useHistoryTarget(serverId: string, workflowId: string, show: Destination['show']) {
  const id = useId();
  useEffect(() => {
    targets.set(id, { serverId, workflowId, show });
    return () => {
      targets.delete(id);
    };
  }, [id, serverId, workflowId, show]);
  return id;
}

export function openHistoricalRun(id: string | undefined, serverId: string, workflowId: string, run: HistoryRun) {
  const target = id && targets.get(id);
  if (!target || serverId !== target.serverId || workflowId !== target.workflowId) return false;
  target.show(run);
  return true;
}
