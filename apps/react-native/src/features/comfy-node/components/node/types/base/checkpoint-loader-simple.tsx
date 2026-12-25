import { ModelSelector } from '@/components/common/selectors/model';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';

interface CheckpointLoaderSimpleProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function CheckpointLoaderSimple({ node, serverId, workflowId }: CheckpointLoaderSimpleProps) {
  const updateNodeInput = useUpdateInput();

  return (
    <BaseNode node={node}>
      <ModelSelector
        value={node.inputs.ckpt_name}
        onChange={(value) => {
          updateNodeInput(workflowId, node.id, 'ckpt_name', value);
        }}
        type="checkpoints"
        classType={node.class_type}
        inputName="ckpt_name"
        serverId={serverId}
      />
    </BaseNode>
  );
}
