import { ModelSelector } from '@/components/common/selectors/model';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import SubItem from '../../common/sub-item';
import { OptionalModelSelector } from './optional-model-selector';

interface MiniMaxH3EasyLoaderProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

/**
 * Loads the five models the H3 bundle needs.
 *
 * Either transformer may be left unset (the extension only requires one of
 * them), which shows up here as whatever "none" entry the server offers.
 */
export default function MiniMaxH3EasyLoader({ node, serverId, workflowId }: MiniMaxH3EasyLoaderProps) {
  const updateNodeInput = useUpdateInput();

  return (
    <BaseNode node={node}>
      <SubItem choice title="FL2VA transformer" node={node} dependencies={['fl2va_model']}>
        <OptionalModelSelector
          fieldTitle="FL2VA transformer"
          value={node.inputs.fl2va_model}
          onChange={(model) => updateNodeInput(workflowId, node.id, 'fl2va_model', model)}
          type="diffusion_models"
          classType={node.class_type}
          inputName="fl2va_model"
          serverId={serverId}
        />
      </SubItem>

      <SubItem choice title="Ref2VA transformer" node={node} dependencies={['ref2va_model']}>
        <OptionalModelSelector
          fieldTitle="Ref2VA transformer"
          value={node.inputs.ref2va_model}
          onChange={(model) => updateNodeInput(workflowId, node.id, 'ref2va_model', model)}
          type="diffusion_models"
          classType={node.class_type}
          inputName="ref2va_model"
          serverId={serverId}
        />
      </SubItem>

      <SubItem choice title="Text encoder" node={node} dependencies={['text_encoder']}>
        <ModelSelector
          value={node.inputs.text_encoder}
          onChange={(model) => updateNodeInput(workflowId, node.id, 'text_encoder', model)}
          type="text_encoders"
          classType={node.class_type}
          inputName="text_encoder"
          serverId={serverId}
        />
      </SubItem>

      <SubItem choice title="Video VAE" node={node} dependencies={['video_vae']}>
        <ModelSelector
          fieldTitle="Video VAE"
          value={node.inputs.video_vae}
          onChange={(model) => updateNodeInput(workflowId, node.id, 'video_vae', model)}
          type="vae"
          classType={node.class_type}
          inputName="video_vae"
          serverId={serverId}
        />
      </SubItem>

      <SubItem choice title="Audio VAE" node={node} dependencies={['audio_vae']}>
        <ModelSelector
          fieldTitle="Audio VAE"
          value={node.inputs.audio_vae}
          onChange={(model) => updateNodeInput(workflowId, node.id, 'audio_vae', model)}
          type="vae"
          classType={node.class_type}
          inputName="audio_vae"
          serverId={serverId}
        />
      </SubItem>
    </BaseNode>
  );
}
