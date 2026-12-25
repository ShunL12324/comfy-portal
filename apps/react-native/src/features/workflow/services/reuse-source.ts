import { getAssetWorkflow, useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { belongsToServer } from '@/features/generation/utils/job-identity';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { parseWorkflowTemplate } from '../utils/workflow-parser';
import type { Workflow } from '../types';

export const savedAsset = (id: string) => useMediaStore.getState().assets.find((item) => item.id === id);

/** Names and file locations are display data, never a way to recover a missing binding. */
export function draftTarget(asset: MediaAsset) {
  const { id, serverId, workflowId, metadata } = asset;
  if (savedAsset(id) !== asset || !(metadata.workflowKey || metadata.workflow)) return;
  const server = useServersStore.getState().servers.find((s) => s.id === serverId);
  if (!belongsToServer({ serverId, destination: metadata.destination }, server)) return;
  const binding = useWorkflowStore.getState().bindings.find((b) => b.serverId === serverId && b.id === workflowId);
  const source = metadata.producedBy;
  if (
    !binding ||
    (source?.serverId && source.serverId !== serverId) ||
    (source?.workflowBindingId && source.workflowBindingId !== workflowId) ||
    (source?.workflowAssetId && source.workflowAssetId !== binding.assetId)
  )
    return;
  return { serverId, workflowId, reuseAssetId: id };
}

/** A detached result may still be inspected and explicitly restored. Never
 * substitute the live workflow for an unreadable snapshot. */
export async function readSavedGraph(asset: MediaAsset): Promise<Workflow | undefined> {
  if (savedAsset(asset.id) !== asset) return;
  try {
    const graph = await getAssetWorkflow(asset);
    if (!graph || savedAsset(asset.id) !== asset) return;
    const nodes = Object.entries(graph);
    if (
      !nodes.length ||
      nodes.some(
        ([id, node]) => !id || id === '__proto__' || !node?.inputs || (node.id !== undefined && node.id !== id),
      )
    )
      return;
    return parseWorkflowTemplate(graph);
  } catch {
    return;
  }
}
