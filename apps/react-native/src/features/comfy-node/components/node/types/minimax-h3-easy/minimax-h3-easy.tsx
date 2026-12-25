import { OptionSelector } from '@/components/common/selectors/option-selector';
import { View, useWindowDimensions } from 'react-native';
import { Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import LatentSizeField from '../../common/latent-size-field';
import SeedControl from '../../common/seed-control';
import { NativeSegments, NativeSwitch } from '@/components/ui/design-system/native-controls';
import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import { Node } from '@/features/workflow/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import { useCallback } from 'react';
import BaseNode from '../../common/base-node';
import PromptField from '../../common/prompt-field';
import SchemaField from '../../common/schema-field';
import SubItem from '../../common/sub-item';
import {
  ASPECT_RATIO_OPTIONS,
  KEYFRAME_ROLE_OPTIONS,
  MODE_OPTIONS,
  NUMBER_FALLBACKS,
  REFERENCE_MENTION_OPTIONS,
  REF_IMAGE_SIZE_OPTIONS,
  RESOLUTION_OPTIONS,
  SCENE_GUIDE_OPTIONS,
  withCurrentValue,
} from './constants';

interface MiniMaxH3EasyProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

function estimatedSize(inputs: Node['inputs']) {
  if (inputs.resolution === 'custom') {
    return typeof inputs.width === 'number' && typeof inputs.height === 'number'
      ? `${inputs.width} × ${inputs.height} px`
      : '';
  }
  if (typeof inputs.aspect_ratio !== 'string' || typeof inputs.resolution !== 'string') return '';
  const [w, h] = inputs.aspect_ratio.split(':').map(Number);
  const short = parseInt(inputs.resolution, 10);
  if (!(w > 0 && h > 0 && short > 0)) return '';
  const long = Math.round((short * Math.max(w, h)) / Math.min(w, h) / 32) * 32;
  return w > h ? `${long} × ${short} px` : `${short} × ${long} px`;
}

/**
 * The extension's main node. Media inputs are wired as links on desktop and
 * aren't editable here; everything else is exposed.
 *
 * Mirrors the extension's own UI in two places: the `advanced` toggle gates
 * the same four fields, and width/height only appear for the `custom`
 * resolution (other presets derive dimensions from the aspect ratio).
 */
export default function MiniMaxH3Easy({ node, serverId, workflowId }: MiniMaxH3EasyProps) {
  const updateNodeInput = useUpdateInput();
  const schema = useNodeSchema(serverId, node.class_type);
  const { width, fontScale } = useWindowDimensions();
  const size = estimatedSize(node.inputs);
  const shared = { node, serverId, workflowId, schema };

  const setInput = useCallback(
    (key: string, value: unknown) => updateNodeInput(workflowId, node.id, key, value),
    [updateNodeInput, workflowId, node.id],
  );

  const isAdvanced = node.inputs.advanced === true;
  const isCustomResolution = node.inputs.resolution === 'custom';
  const isReferenceMode = node.inputs.mode === 'reference';

  return (
    <BaseNode node={node}>
      {MODE_OPTIONS.some((option) => option.value === node.inputs.mode) ? (
        <SubItem
          title="Mode"
          rightComponent={
            <View
              style={{
                width:
                  fontScale > 1.25
                    ? '100%'
                    : width < t.navigation.compactWidth
                      ? t.node.narrowControlWidth
                      : t.node.controlWidth,
              }}
            >
              <NativeSegments
                strong
                label="Mode"
                options={['Image', 'Reference']}
                value={isReferenceMode ? 'Reference' : 'Image'}
                onChange={(next) => setInput('mode', next === 'Reference' ? 'reference' : 'image')}
              />
            </View>
          }
        />
      ) : (
        <SubItem choice title="Mode" node={node} dependencies={['mode']}>
          <OptionSelector
            value={node.inputs.mode ?? 'image'}
            onChange={(value) => setInput('mode', value)}
            options={withCurrentValue(MODE_OPTIONS, node.inputs.mode)}
            title="Mode"
          />
        </SubItem>
      )}

      <PromptField
        node={node}
        workflowId={workflowId}
        inputKey="prompt"
        title="Prompt"
        placeholder="Describe the video…"
      />

      <SubItem choice title="Resolution" node={node} dependencies={['resolution']}>
        <OptionSelector
          value={node.inputs.resolution ?? '480P'}
          onChange={(value) => setInput('resolution', value)}
          options={withCurrentValue(RESOLUTION_OPTIONS, node.inputs.resolution)}
          title="Resolution"
        />
      </SubItem>

      {!isCustomResolution && (
        <SubItem choice title="Aspect ratio" node={node} dependencies={['aspect_ratio']}>
          <OptionSelector
            value={node.inputs.aspect_ratio ?? '16:9'}
            onChange={(value) => setInput('aspect_ratio', value)}
            options={withCurrentValue(ASPECT_RATIO_OPTIONS, node.inputs.aspect_ratio)}
            title="Aspect ratio"
          />
        </SubItem>
      )}

      {isCustomResolution && (
        <LatentSizeField {...shared} fallback={{ width: NUMBER_FALLBACKS.width, height: NUMBER_FALLBACKS.height }} />
      )}

      <SchemaField {...shared} inputKey="seconds" title="Duration (s)" fallback={NUMBER_FALLBACKS.seconds} />
      {isReferenceMode && (
        <SchemaField
          {...shared}
          inputKey="reference_strength"
          title="Reference strength"
          fallback={{ kind: 'float', min: 0, max: 1, step: 0.01 }}
        />
      )}
      {typeof node.inputs.seed === 'number' && <SeedControl node={node} workflowId={workflowId} inputKey="seed" />}
      {!!size && (
        <Copy size="metadata" muted>
          {size}
        </Copy>
      )}

      <SubItem choice title="Scene guide" node={node} dependencies={['prompt_optimizer_scene_guide']}>
        <OptionSelector
          value={node.inputs.prompt_optimizer_scene_guide ?? 'none'}
          onChange={(value) => setInput('prompt_optimizer_scene_guide', value)}
          options={withCurrentValue(SCENE_GUIDE_OPTIONS, node.inputs.prompt_optimizer_scene_guide)}
          title="Scene guide"
        />
      </SubItem>

      <SubItem
        node={node}
        dependencies={['prompt_optimizer_settings']}
        title="Prompt optimizer"
        rightComponent={
          <NativeSwitch
            label="Prompt optimizer"
            value={node.inputs.prompt_optimizer_settings === true}
            onValueChange={(value: boolean) => setInput('prompt_optimizer_settings', value)}
          />
        }
      />

      <SubItem
        node={node}
        dependencies={['advanced']}
        title="Advanced"
        rightComponent={
          <NativeSwitch
            label="Advanced"
            value={isAdvanced}
            onValueChange={(value: boolean) => setInput('advanced', value)}
          />
        }
      />

      {isAdvanced && (
        <>
          <SchemaField {...shared} inputKey="fps" title="FPS" fallback={NUMBER_FALLBACKS.fps} />

          {!isReferenceMode && (
            <SubItem choice title="Single image is" node={node} dependencies={['keyframe_role']}>
              <OptionSelector
                value={node.inputs.keyframe_role ?? 'first'}
                onChange={(value) => setInput('keyframe_role', value)}
                options={withCurrentValue(KEYFRAME_ROLE_OPTIONS, node.inputs.keyframe_role)}
                title="Single image is"
              />
            </SubItem>
          )}

          {isReferenceMode && (
            <>
              <SubItem choice title="Reference image size" node={node} dependencies={['ref_image_size']}>
                <OptionSelector
                  value={node.inputs.ref_image_size ?? '1k'}
                  onChange={(value) => setInput('ref_image_size', value)}
                  options={withCurrentValue(REF_IMAGE_SIZE_OPTIONS, node.inputs.ref_image_size)}
                  title="Reference image size"
                />
              </SubItem>
              <SubItem choice title="Mention media" node={node} dependencies={['reference_mention_mode']}>
                <OptionSelector
                  value={node.inputs.reference_mention_mode ?? 'index'}
                  onChange={(value) => setInput('reference_mention_mode', value)}
                  options={withCurrentValue(REFERENCE_MENTION_OPTIONS, node.inputs.reference_mention_mode)}
                  title="Mention media"
                />
              </SubItem>
            </>
          )}
        </>
      )}
    </BaseNode>
  );
}
