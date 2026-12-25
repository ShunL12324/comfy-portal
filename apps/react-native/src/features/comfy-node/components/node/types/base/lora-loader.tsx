import { loraStrengthValue } from '@/features/comfy-node/utils/lora-strength';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import LoraRow from '../../common/lora-row';

interface LoraLoaderProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function LoraLoader({ node, serverId, workflowId }: LoraLoaderProps) {
  const updateNodeInput = useUpdateInput();

  return (
    <BaseNode node={node}>
      <LoraRow
        title="LoRA"
        serverId={serverId}
        lora={node.inputs.lora_name}
        onLoraChange={(value) => updateNodeInput(workflowId, node.id, 'lora_name', value)}
        classType={node.class_type}
        strengthKind="model"
        strength={loraStrengthValue(node.inputs.strength_model)}
        onStrengthChange={(value) => updateNodeInput(workflowId, node.id, 'strength_model', value)}
        clipStrength={loraStrengthValue(node.inputs.strength_clip)}
        onClipStrengthChange={(value) => updateNodeInput(workflowId, node.id, 'strength_clip', value)}
      />
    </BaseNode>
  );
}
