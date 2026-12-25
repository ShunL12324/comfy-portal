import { flushPromptDrafts } from '@/features/comfy-node/utils/prompt-draft';
import { draftKey, getRunDraft, updateRunDraft, useDraftGraph } from '@/features/workflow/stores/run-draft';
import { useWorkflowStore, type NodeInputUpdate } from '@/features/workflow/stores/workflow-store';
import type { Workflow } from '@/features/workflow/types';

export interface WorkflowTarget {
  serverId: string;
  workflowId: string;
  reuseAssetId?: string;
  /** Captured at the start of the visit, held in memory only. */
  current?: () => boolean;
}

export function workflowSession({ serverId, workflowId, reuseAssetId }: WorkflowTarget) {
  return reuseAssetId === undefined ? workflowId : draftKey(serverId, workflowId, reuseAssetId);
}

/** Read and write the exact same object as Run. An expired draft never becomes an edit to its source. */
export function currentWorkflow({ serverId, workflowId, reuseAssetId, current }: WorkflowTarget) {
  if (current && !current()) return;
  flushPromptDrafts();
  const record = useWorkflowStore.getState().workflow.find((w) => w.id === workflowId && w.serverId === serverId);
  if (!record || reuseAssetId === undefined) return record;
  const data = getRunDraft(serverId, workflowId, reuseAssetId);
  return data ? { ...record, data } : undefined;
}

export function writeWorkflow(target: WorkflowTarget, updates: NodeInputUpdate[], expected: Workflow) {
  if (target.current && !target.current()) return false;
  const { serverId, workflowId, reuseAssetId } = target;
  if (reuseAssetId !== undefined) return updateRunDraft(serverId, workflowId, reuseAssetId, updates, expected);
  const store = useWorkflowStore.getState();
  const current = store.workflow.find((w) => w.serverId === serverId && w.id === workflowId);
  if (!current || updates.some(({ nodeId }) => !expected[nodeId] || current.data[nodeId] !== expected[nodeId]))
    return false;
  store.updateNodeInputs(workflowId, updates);
  return true;
}

export function useWorkflowTarget(target: WorkflowTarget | null) {
  const record = useWorkflowStore(
    (s) => target && s.workflow.find((w) => w.id === target.workflowId && w.serverId === target.serverId),
  );
  const reuse = target && target.reuseAssetId !== undefined;
  const draft = useDraftGraph(reuse ? workflowSession(target) : '');
  if (!record || !reuse) return record;
  return draft ? { ...record, data: draft } : undefined;
}
