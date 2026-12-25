import { sameConnection } from '@/features/server/utils/connection-identity';
import { useNodeForm } from './node-form';
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { editorGraph } from '@/features/workflow/stores/editor-graph';
import type { Node } from '@/features/workflow/types';
import { connectionIsCurrent, useServerConnection } from '@/hooks/use-server-connection';

/** A picker or transfer started for this mounted input cannot follow a
 * different server, workflow or node. The store preserves untouched nodes. */
export function useMediaTarget(serverId: string, workflowId: string, node: Node, inputKey: string) {
  const form = useNodeForm();
  const destination = useServerConnection(serverId);
  const connection = form?.connection && !sameConnection(form.connection, destination) ? undefined : destination;
  const nodeId = node.id;
  // Keep a local preview through the immutable input edit made by its own upload.
  const field = useMemo(
    () => ({ connection, workflowId, nodeId, inputKey }),
    [connection, workflowId, nodeId, inputKey],
  );
  const target = useMemo(() => ({ field, node }), [field, node]);
  const mounted = useRef<typeof target | null>(null);
  useLayoutEffect(() => {
    mounted.current = target;
    return () => {
      mounted.current = null;
    };
  }, [target]);

  const current = useCallback(() => {
    if (mounted.current !== target || !connection || !connectionIsCurrent(connection)) return false;
    const graph = editorGraph(workflowId, serverId);
    return (
      graph?.[node.id] === (form?.original ?? node) &&
      (!form || form.read().node === node) &&
      !Array.isArray(node.inputs[inputKey])
    );
  }, [target, connection, serverId, workflowId, node, inputKey, form]);
  return { serverId, connection, field, current };
}

export type MediaTarget = ReturnType<typeof useMediaTarget>;
