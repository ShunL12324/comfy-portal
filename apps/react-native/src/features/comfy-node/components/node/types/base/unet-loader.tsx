import { ModelSelector } from '@/components/common/selectors/model';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import SubItem from '../../common/sub-item';
interface UNETLoaderProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function UNETLoader({ node, serverId, workflowId }: UNETLoaderProps) {
  const updateNodeInput = useUpdateInput();
  return (
    <BaseNode node={node}>
      <ModelSelector
        fieldTitle="Transformer"
        optional={node.class_type === 'OptionalModelSelector'}
        value={node.inputs.unet_name}
        onChange={(model) => {
          updateNodeInput(workflowId, node.id, 'unet_name', model);
        }}
        type="diffusion_models"
        classType={node.class_type}
        inputName="unet_name"
        serverId={serverId}
      />
      <SubItem choice title="Weight type" node={node} dependencies={['weight_dtype']}>
        <OptionSelector
          title="Weight type"
          value={node.inputs.weight_dtype}
          onChange={(value) => {
            updateNodeInput(workflowId, node.id, 'weight_dtype', value);
          }}
          options={[
            {
              value: 'default',
              label: 'Default',
            },
            {
              value: 'fp8_e4m3fn',
              label: 'fp8_e4m3fn',
            },
            {
              value: 'fp8_e4m3fn_fast',
              label: 'fp8_e4m3fn_fast',
            },
            {
              value: 'fp8_e5m2',
              label: 'fp8_e5m2',
            },
          ]}
        />
      </SubItem>
    </BaseNode>
  );
}
