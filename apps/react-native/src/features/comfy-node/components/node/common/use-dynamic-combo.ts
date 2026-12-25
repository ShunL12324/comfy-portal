import { dynamicComboUpdates } from '@/features/comfy-node/utils/schema-inputs';
import { useUpdateInputs } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import { WidgetSpec } from '@/services/node-schema';
import { useCallback } from 'react';

/**
 * The change handler for a dynamic combo (`COMFY_DYNAMICCOMBO_V3`): switching
 * the option swaps its `<combo>.<child>` inputs in one write (see
 * `dynamicComboUpdates`). `fallback` mirrors the node's own option children so
 * switching works before the server's definition loads; the server's wins.
 */
export function useDynamicComboChange(
  node: Node,
  serverId: string,
  workflowId: string,
  comboKey: string,
  fallback: Record<string, Record<string, WidgetSpec>>,
): (next: unknown) => void {
  const updateNodeInputs = useUpdateInputs();
  const spec = useNodeSchema(serverId, node.class_type)?.inputs[comboKey];
  const children = (spec?.kind === 'combo' && spec.children) || fallback;
  return useCallback(
    (next: unknown) => {
      if (typeof next !== 'string') return;
      const updates = dynamicComboUpdates(node.inputs, comboKey, next, children);
      updateNodeInputs(
        workflowId,
        Object.entries(updates).map(([inputKey, value]) => ({ nodeId: node.id, inputKey, value })),
      );
    },
    [node.inputs, node.id, comboKey, children, updateNodeInputs, workflowId],
  );
}
