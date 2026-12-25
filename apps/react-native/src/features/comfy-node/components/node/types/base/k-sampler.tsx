import { SamplerSelector } from '@/components/common/selectors/sampler';
import { SchedulerSelector } from '@/components/common/selectors/scheduler';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import { AdvancedInputs } from '../../common/node-disclosure';
import { isLink } from '@/features/workflow/utils/apply-bypass';
import BaseNode from '../../common/base-node';
import SchemaField from '../../common/schema-field';
import SeedControl from '../../common/seed-control';
import SubItem from '../../common/sub-item';
import { CORE_NUMBER_SPECS } from './core-number-specs';

const SPECS = CORE_NUMBER_SPECS.KSampler;

interface KSamplerProps {
  node: Node;
  serverId: string;
  workflowId: string;
}
export default function KSampler({ node, serverId, workflowId }: KSamplerProps) {
  const updateNodeInput = useUpdateInput();
  const schema = useNodeSchema(serverId, node.class_type);
  const shared = { node, serverId, workflowId, schema };

  return (
    <BaseNode node={node}>
      <SeedControl node={node} workflowId={workflowId} inputKey="seed" title="Seed" />
      <SchemaField {...shared} inputKey="steps" title="Steps" fallback={SPECS.steps} />
      <SchemaField {...shared} inputKey="cfg" title="CFG" fallback={SPECS.cfg} />
      <SubItem choice title="Sampler" node={node} dependencies={['sampler_name']}>
        <SamplerSelector
          options={schema?.inputs.sampler_name?.kind === 'combo' ? schema.inputs.sampler_name.options : undefined}
          value={node.inputs.sampler_name}
          onChange={(value) => updateNodeInput(workflowId, node.id, 'sampler_name', value)}
        />
      </SubItem>
      <SubItem choice title="Scheduler" node={node} dependencies={['scheduler']}>
        <SchedulerSelector
          options={schema?.inputs.scheduler?.kind === 'combo' ? schema.inputs.scheduler.options : undefined}
          value={node.inputs.scheduler}
          onChange={(value) => updateNodeInput(workflowId, node.id, 'scheduler', value)}
        />
      </SubItem>
      {node.inputs.denoise !== undefined && !isLink(node.inputs.denoise) && (
        <AdvancedInputs>
          <SchemaField {...shared} inputKey="denoise" title="Denoise" fallback={SPECS.denoise} />
        </AdvancedInputs>
      )}
    </BaseNode>
  );
}
