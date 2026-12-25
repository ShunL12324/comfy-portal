import { useNodeSchema } from '@/hooks/use-node-schema';
import { SamplerSelector } from '@/components/common/selectors/sampler';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import SubItem from '../../common/sub-item';

interface KSamplerSelectProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function KSamplerSelect({ node, serverId, workflowId }: KSamplerSelectProps) {
  const schema = useNodeSchema(serverId, node.class_type);
  const updateNodeInput = useUpdateInput();
  return (
    <BaseNode node={node}>
      <SubItem choice title="Sampler" node={node} dependencies={['sampler_name']}>
        <SamplerSelector
          options={schema?.inputs.sampler_name?.kind === 'combo' ? schema.inputs.sampler_name.options : undefined}
          value={node.inputs.sampler_name}
          onChange={(value) => {
            updateNodeInput(workflowId, node.id, 'sampler_name', value);
          }}
        />
      </SubItem>
    </BaseNode>
  );
}
