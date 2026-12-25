import { ModelSelector } from '@/components/common/selectors/model';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';

interface CLIPVisionLoaderProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function CLIPVisionLoader({ node, serverId, workflowId }: CLIPVisionLoaderProps) {
  const updateNodeInput = useUpdateInput();
  return (
    <BaseNode node={node}>
      <ModelSelector
        value={node.inputs.clip_name}
        onChange={(model) => {
          updateNodeInput(workflowId, node.id, 'clip_name', model);
        }}
        type="clip_vision"
        classType={node.class_type}
        inputName="clip_name"
        serverId={serverId}
      />
    </BaseNode>
  );
}
