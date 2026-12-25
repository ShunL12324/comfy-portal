import { ModelSelector } from '@/components/common/selectors/model';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';

interface VAELoaderProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function VAELoader({ node, serverId, workflowId }: VAELoaderProps) {
  const updateNodeInput = useUpdateInput();
  return (
    <BaseNode node={node}>
      <ModelSelector
        value={node.inputs.vae_name}
        onChange={(model) => {
          updateNodeInput(workflowId, node.id, 'vae_name', model);
        }}
        type="vae"
        classType={node.class_type}
        inputName="vae_name"
        serverId={serverId}
      />
    </BaseNode>
  );
}
