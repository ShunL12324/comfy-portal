import { draftGraph, isDraftKey } from './run-draft';
import { useWorkflowStore } from './workflow-store';

/** Resolve once, when performing the action. An expired private draft can never
 * fall through to a saved workflow, including for asynchronous media callbacks. */
export function editorGraph(key: string, serverId?: string) {
  if (isDraftKey(key)) return draftGraph(key, serverId);
  return useWorkflowStore
    .getState()
    .workflow.find((record) => record.id === key && (serverId === undefined || record.serverId === serverId))?.data;
}

/** Reusing a saved shot starts with its recorded seed, including on an explicitly
 * restored copy. Choosing Random still opts in per node and input. */
export function fixedSeedSource(key: string) {
  return (
    isDraftKey(key) || useWorkflowStore.getState().workflow.find((item) => item.id === key)?.addMethod === 'restored'
  );
}
