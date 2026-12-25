import { SamplerSelector } from '@/components/common/selectors/sampler';
import { SchedulerSelector } from '@/components/common/selectors/scheduler';
import { NativeSwitch } from '@/components/ui/design-system/native-controls';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import { AdvancedInputs } from '../../common/node-disclosure';
import BaseNode from '../../common/base-node';
import SchemaField from '../../common/schema-field';
import SeedControl from '../../common/seed-control';
import SubItem from '../../common/sub-item';
import { CORE_NUMBER_SPECS } from './core-number-specs';

const SPECS = CORE_NUMBER_SPECS.KSamplerAdvanced;

interface KSamplerAdvancedProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function KSamplerAdvanced({ node, serverId, workflowId }: KSamplerAdvancedProps) {
  const updateNodeInput = useUpdateInput();
  const schema = useNodeSchema(serverId, node.class_type);
  const shared = { node, serverId, workflowId, schema };

  return (
    <BaseNode node={node}>
      <SeedControl node={node} workflowId={workflowId} inputKey="noise_seed" />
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
      <AdvancedInputs>
        <SubItem
          node={node}
          dependencies={['add_noise']}
          title="Add noise"
          rightComponent={
            <NativeSwitch
              label="Add noise"
              value={node.inputs.add_noise === 'enable'}
              onValueChange={(value: boolean) => {
                updateNodeInput(workflowId, node.id, 'add_noise', value ? 'enable' : 'disable');
              }}
            />
          }
        />
        <SchemaField {...shared} inputKey="start_at_step" title="Start at step" fallback={SPECS.start_at_step} />
        <SchemaField {...shared} inputKey="end_at_step" title="End at step" fallback={SPECS.end_at_step} />
        <SubItem
          node={node}
          dependencies={['return_with_leftover_noise']}
          title="Return with leftover noise"
          rightComponent={
            <NativeSwitch
              label="Return with leftover noise"
              value={node.inputs.return_with_leftover_noise === 'enable'}
              onValueChange={(value: boolean) =>
                updateNodeInput(workflowId, node.id, 'return_with_leftover_noise', value ? 'enable' : 'disable')
              }
            />
          }
        />
      </AdvancedInputs>
    </BaseNode>
  );
}
