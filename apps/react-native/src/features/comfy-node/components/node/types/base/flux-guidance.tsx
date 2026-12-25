import { NumberInput } from '@/components/self-ui/number-input';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import SubItem from '../../common/sub-item';
interface FluxGuidanceProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function FluxGuidance({ node, serverId, workflowId }: FluxGuidanceProps) {
  const updateNodeInput = useUpdateInput();
  return (
    <BaseNode node={node}>
      <SubItem title="Guidance" inline>
        <NumberInput
          layout="inline"
          value={node.inputs.guidance}
          onChange={(value) => {
            updateNodeInput(workflowId, node.id, 'guidance', value);
          }}
          minValue={0}
          maxValue={100}
          step={0.1}
          decimalPlaces={1}
        />
      </SubItem>
    </BaseNode>
  );
}
