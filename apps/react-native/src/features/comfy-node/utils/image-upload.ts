import {
  consumeSharedImage,
  wasSharedImageConsumed,
  deliveryCurrent,
} from '@/features/quick-action/services/shared-image';
import { useServersStore } from '@/features/server/stores/server-store';
import type { ServerConnection } from '@/hooks/use-server-connection';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { editorGraph } from '@/features/workflow/stores/editor-graph';
import type { Node } from '@/features/workflow/types';
import { sharedImageTarget } from '@/features/workflow/utils/run-nodes';

type Target = { node: Node; server?: ServerConnection; serverId: string; workflowId: string };

function current({ node, server, serverId, workflowId }: Target) {
  const connection = useServersStore.getState().servers.find((s) => s.id === serverId);
  const graph = editorGraph(workflowId, serverId);
  // The store preserves a node's identity across unrelated edits. A sync, hand edit or a
  // newly linked input invalidates an upload, even if the new node happens to have the same ID.
  return (
    !!graph && graph[node.id] === node && !!sharedImageTarget(graph, node.id) && sameConnection(server, connection)
  );
}

export function claimSharedImage(target: Target, sharedImageId: string) {
  if (wasSharedImageConsumed(sharedImageId)) return { kind: 'handled' } as const;
  if (!current(target)) return { kind: 'expired' } as const;
  const { serverId, workflowId, node } = target;
  const uri = consumeSharedImage({ serverId, workflowId, targetNodeId: node.id, sharedImageId });
  return uri ? ({ kind: 'ready', uri } as const) : ({ kind: 'expired' } as const);
}

// Keep different uploads into the same still-unmodified node in start order even across
// a remount. No URI or connection information survives here.
const latest = new WeakMap<Node, object>();

export function beginImageUpload(target: Target, shareId?: string) {
  const token = {};
  latest.set(target.node, token);
  return {
    cancel: () => {
      if (latest.get(target.node) === token) latest.delete(target.node);
    },
    current: () => {
      if (latest.get(target.node) !== token || !current(target)) return false;
      return !shareId || deliveryCurrent(shareId);
    },
  };
}
