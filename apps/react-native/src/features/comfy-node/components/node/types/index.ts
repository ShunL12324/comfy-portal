import { Node } from '@/features/workflow/types';
import { ComponentType } from 'react';
import UnknownNode from '../common/unknown-node';
import BasicGuider from './base/basic-guider';
import BasicScheduler from './base/basic-scheduler';
import CheckpointLoaderSimple from './base/checkpoint-loader-simple';
import CLIPLoader from './base/clip-loader';
import CLIPSetLastLayer from './base/clip-set-last-layer';
import CLIPTextEncode from './base/clip-text-encode';
import CLIPTextEncodeSDXL from './base/clip-text-encode-sdxl';
import CLIPVisionEncode from './base/clip-vision-encode';
import CLIPVisionLoader from './base/clip-vision-loader';
import DualCLIPLoader from './base/dual-clip-loader';
import EmptyLatentImage from './base/empty-latent-image';
import EmptySD3LatentImage from './base/empty-sd3-latent-image';
import FluxGuidance from './base/flux-guidance';
import ImagePadForOutpaint from './base/image-pad-for-outpaint';
import ImageScale from './base/image-scale';
import ImageScaleBy from './base/image-scale-by';
import KSampler from './base/k-sampler';
import KSamplerAdvanced from './base/k-sampler-advanced';
import KSamplerSelect from './base/k-sampler-select';
import LoadAudio from './base/load-audio';
import LoadImage from './base/load-image';
import LoadVideo from './base/load-video';
import LoraLoader from './base/lora-loader';
import LoraLoaderModelOnly from './base/lora-loader-model-only';
import ModelSamplingFlux from './base/model-sampling-flux';
import ModelSamplingSD3 from './base/model-sampling-sd3';
import PreviewImage from './base/preview-image';
import PrimitiveStringMultiline from './base/primitive-string-multiline';
import RandomNoise from './base/random-noise';
import SamplerCustomAdvanced from './base/sampler-custom-advanced';
import SaveImage from './base/save-image';
import TextEncodeQwenImageEditPlus from './base/text-encode-qwen-image-edit-plus';
import TextEncodeQwenImage21 from './base/text-encode-qwen-image-21';
import QwenImage21Cache from './base/qwen-image-21-cache';
import CreateVideo from './base/create-video';
import SaveVideo from './base/save-video';
import UNETLoader from './base/unet-loader';
import VAEDecode from './base/vae-decode';
import VAEEncode from './base/vae-encode';
import VAEEncodeForInpaint from './base/vae-encode-for-inpaint';
import VAELoader from './base/vae-loader';
import WanImageToVideo from './base/wan-image-to-video';
import ComfyMathExpression from './base/comfy-math-expression';
import ImageScaleToTotalPixels from './base/image-scale-to-total-pixels';
import ManualSigmas from './base/manual-sigmas';
import ModelAttentionBackend from './base/model-attention-backend';
import PrimitiveInt from './base/primitive-int';
import ResolutionSelector from './base/resolution-selector';
import SAM3TemporalMask from './base/sam3-temporal-mask';
import ImageResizeKJv2 from './kj-nodes/image-resize-kjv2';
import MVExSubjectCropParallel from './mask-vid-experiments/mvex-subject-crop-parallel';
import MVExSubjectUncrop from './mask-vid-experiments/mvex-subject-uncrop';
import MiniMaxCropTarget from './minimax-h3/minimax-crop-target';
import MiniMaxH3AdaptiveLoader from './minimax-h3/minimax-h3-adaptive-loader';
import MiniMaxH3ImageToVideo from './minimax-h3/minimax-h3-image-to-video';
import MiniMaxH3SigmaShift from './minimax-h3/minimax-h3-sigma-shift';
import MiniMaxH3OptionalShift from './minimax-h3/minimax-h3-optional-shift';
import MiniMaxH3ReferenceToVideo from './minimax-h3/minimax-h3-reference-to-video';
import MiniMaxTrimFrames from './minimax-h3/minimax-trim-frames';
import MiniMaxVideoEncodeCached from './minimax-h3/minimax-video-encode-cached';
import NKDAVLatentPreencoded from './nkd-nodes/nkd-av-latent-preencoded';
import NKDMaskOps from './nkd-nodes/nkd-mask-ops';
import NKDMaskOpsLean from './nkd-nodes/nkd-mask-ops-lean';
import OpenAICompatibleChat from './openai-compatible/openai-compatible-chat';
import PowerLoraLoader from './rgthree/power-lora-loader';
import VHSLoadVideo from './video-helper-suite/vhs-load-video';
import VHSLoadVideoFFmpeg from './video-helper-suite/vhs-load-video-ffmpeg';
import VHSLoadVideoTrimSeek from './video-helper-suite/vhs-load-video-trim-seek';
import MiniMaxH3Easy from './minimax-h3-easy/minimax-h3-easy';
import MiniMaxH3EasyLoader from './minimax-h3-easy/minimax-h3-easy-loader';
import MiniMaxH3EasyMediaBridge from './minimax-h3-easy/minimax-h3-easy-media-bridge';
import VHS_VideoCombine from './video-helper-suite/vhs-video-combine';
import PrimitiveBoolean from './base/primitive-boolean';
import PrimitiveFloat from './base/primitive-float';
import PrimitiveString from './base/primitive-string';
import CustomCombo from './base/custom-combo';
import ComfySwitchNode from './base/comfy-switch-node';
import MaskComposite from './base/mask-composite';
import ImageToMask from './base/image-to-mask';
import ImageBlend from './base/image-blend';
import ImageCompositeMasked from './base/image-composite-masked';
import ImageFromBatch from './base/image-from-batch';
import EmptyImage from './base/empty-image';
import BlockSparseAttention from './base/block-sparse-attention';
import MiniMaxH3AddGuide from './minimax-h3/minimax-h3-add-guide';
import MiniMaxLoadImageOptional from './minimax-h3/minimax-load-image-optional';
import MiniMaxLoadVideoOptional from './minimax-h3/minimax-load-video-optional';
import { MiniMaxMarginPxToScale, MiniMaxPxToCropPx, MiniMaxScaleBoxes } from './minimax-h3/minimax-crop-helpers';
import MinimaxH3LatentUpscaler3D from './minimax-h3-latent-upscaler/minimax-h3-latent-upscaler-3d';
import RgthreeSeed from './rgthree/seed';
import H3PowerLoraStack from './h3-power-lora-stack/h3-power-lora-stack';
import HaltExecution from './control-flow-utils/halt-execution';
import ExclusionMaskStrength from './minimax-swap-tools/exclusion-mask-strength';
import ExclusionMaskSwitch from './minimax-swap-tools/exclusion-mask-switch';
import SAM3OptionalExclusion from './minimax-swap-tools/sam3-optional-exclusion';
import RTXVideoSuperResolution from './nvidia-vfx/rtx-video-super-resolution';
import LokkenVideoPostProcessing from './lokken/lokken-video-post-processing';
import AIOPromptEnhancer from './aio-prompt-enhancer/aio-prompt-enhancer';
import ImmutableNode from '../common/immutable-node';
interface NodeContentProps {
  node: Node;
  serverId: string;
  workflowId: string;
  sharedImageId?: string;
}

// Keep literal server class names quoted, including those that happen to be identifiers.
// prettier-ignore
export const nodeComponentMap: Record<string, ComponentType<NodeContentProps>> = {
  'CheckpointLoaderSimple': CheckpointLoaderSimple,
  'KSampler': KSampler,
  'KSamplerAdvanced': KSamplerAdvanced,
  'CLIPTextEncode': CLIPTextEncode,
  'CLIPSetLastLayer': CLIPSetLastLayer,
  'EmptyLatentImage': EmptyLatentImage,
  'VAEDecode': VAEDecode,
  'PreviewImage': PreviewImage,
  'SaveImage': SaveImage,
  'LoraLoader': LoraLoader,
  'FluxGuidance': FluxGuidance,
  'UNETLoader': UNETLoader,
  'VAELoader': VAELoader,
  'DualCLIPLoader': DualCLIPLoader,
  'SamplerCustomAdvanced': SamplerCustomAdvanced,
  'KSamplerSelect': KSamplerSelect,
  'BasicScheduler': BasicScheduler,
  'BasicGuider': BasicGuider,
  'RandomNoise': RandomNoise,
  'EmptySD3LatentImage': EmptySD3LatentImage,
  'ModelSamplingFlux': ModelSamplingFlux,
  'VAEEncode': VAEEncode,
  'LoadImage': LoadImage,
  'LoadVideo': LoadVideo,
  'LoadAudio': LoadAudio,
  'ImageScale': ImageScale,
  'CLIPTextEncodeSDXL': CLIPTextEncodeSDXL,
  'VAEEncodeForInpaint': VAEEncodeForInpaint,
  'ImagePadForOutpaint': ImagePadForOutpaint,
  'LoraLoaderModelOnly': LoraLoaderModelOnly,
  'CLIPVisionLoader': CLIPVisionLoader,
  'CLIPVisionEncode': CLIPVisionEncode,
  'CLIPLoader': CLIPLoader,
  'PrimitiveStringMultiline': PrimitiveStringMultiline,
  'WanImageToVideo': WanImageToVideo,
  'ModelSamplingSD3': ModelSamplingSD3,
  'VHS_VideoCombine': VHS_VideoCombine,
  'ImageScaleBy': ImageScaleBy,
  'ImageResizeKJv2': ImageResizeKJv2,
  'TextEncodeQwenImageEditPlus': TextEncodeQwenImageEditPlus,
  'TextEncodeQwenImage21': TextEncodeQwenImage21,
  'QwenImage21Cache': QwenImage21Cache,
  'CreateVideo': CreateVideo,
  'SaveVideo': SaveVideo,
  'GetImageSize': ImmutableNode,
  'PrimitiveInt': PrimitiveInt,
  'ResolutionSelector': ResolutionSelector,
  'ImageScaleToTotalPixels': ImageScaleToTotalPixels,
  'ManualSigmas': ManualSigmas,
  'ModelAttentionBackend': ModelAttentionBackend,
  'ComfyMathExpression': ComfyMathExpression,
  'SAM3TemporalMask': SAM3TemporalMask,
  'PrimitiveBoolean': PrimitiveBoolean,
  'PrimitiveFloat': PrimitiveFloat,
  'PrimitiveString': PrimitiveString,
  'CustomCombo': CustomCombo,
  'ComfySwitchNode': ComfySwitchNode,
  'MaskComposite': MaskComposite,
  'ImageToMask': ImageToMask,
  'ImageBlend': ImageBlend,
  'ImageCompositeMasked': ImageCompositeMasked,
  'ImageFromBatch': ImageFromBatch,
  'EmptyImage': EmptyImage,
  'BlockSparseAttention': BlockSparseAttention,
  // Link-only nodes: nothing to edit, but recognised.
  'BatchImagesNode': ImmutableNode,
  'PreviewAny': ImmutableNode,
  'VAEDecodeAudio': ImmutableNode,
  'LTXVConcatAVLatent': ImmutableNode,
  'LTXVSeparateAVLatent': ImmutableNode,
  'MaskToImage': ImmutableNode,
  // UI-only: never queued (`UI_ONLY_CLASSES`), so there is nothing to set.
  'Note': ImmutableNode,
  'MarkdownNote': ImmutableNode,
  'Mute / Bypass Relay (rgthree)': ImmutableNode,
  'Mute / Bypass Repeater (rgthree)': ImmutableNode,

  // Video Helper Suite
  'VHS_LoadVideo': VHSLoadVideo,
  'VHS_LoadVideoFFmpeg': VHSLoadVideoFFmpeg,
  'VHS_LoadVideoTrimSeek': VHSLoadVideoTrimSeek,
  'VHS_VideoInfo': ImmutableNode,

  // rgthree. Any Switch passes on the first of its wired inputs that has a value: nothing to set.
  'Power Lora Loader (rgthree)': PowerLoraLoader,
  'PowerLoraLoader': PowerLoraLoader,
  'OptionalModelSelector': UNETLoader,
  'Seed (rgthree)': RgthreeSeed,
  'Any Switch (rgthree)': ImmutableNode,

  // KJNodes
  'FloatConstant': PrimitiveFloat,

  // ControlFlowUtils
  'HaltExecution': HaltExecution,

  // Single-purpose custom nodes
  'AIOPromptEnhancer': AIOPromptEnhancer,
  'H3PowerLoraStack': H3PowerLoraStack,
  'MinimaxH3LatentUpscaler3D': MinimaxH3LatentUpscaler3D,
  'RTXVideoSuperResolution': RTXVideoSuperResolution,
  'LokkenVideoPostProcessing': LokkenVideoPostProcessing,

  // MiniMax swap tools
  'ExclusionMaskStrength': ExclusionMaskStrength,
  'ExclusionMaskSwitch': ExclusionMaskSwitch,
  'SAM3OptionalExclusion': SAM3OptionalExclusion,

  // OpenAI-compatible LLM
  'OpenAICompatibleChat': OpenAICompatibleChat,

  // MiniMax H3: core nodes (comfy_extras/nodes_minimax_h3.py), then the multi-GPU loader and face-swap helpers
  'MiniMaxH3ImageToVideo': MiniMaxH3ImageToVideo,
  'MiniMaxH3SigmaShift': MiniMaxH3SigmaShift,
  'MiniMaxH3AdaptiveLoader': MiniMaxH3AdaptiveLoader,
  'MiniMaxH3OptionalShift': MiniMaxH3OptionalShift,
  'MiniMaxH3ReferenceToVideo': MiniMaxH3ReferenceToVideo,
  'MiniMaxCropTarget': MiniMaxCropTarget,
  'MiniMaxTrimFrames': MiniMaxTrimFrames,
  'MiniMaxVideoEncodeCached': MiniMaxVideoEncodeCached,
  'MiniMaxH3AddGuide': MiniMaxH3AddGuide,
  'MiniMaxLoadImageOptional': MiniMaxLoadImageOptional,
  'MiniMaxLoadVideoOptional': MiniMaxLoadVideoOptional,
  'MiniMaxScaleBoxes': MiniMaxScaleBoxes,
  'MiniMaxMarginPxToScale': MiniMaxMarginPxToScale,
  'MiniMaxPxToCropPx': MiniMaxPxToCropPx,
  'MiniMaxH3SPVAEDecode': ImmutableNode,
  'MiniMaxPadFrames': ImmutableNode,

  // MaskVidExperiments
  'MVExSubjectCropParallel': MVExSubjectCropParallel,
  'MVExSubjectUncrop': MVExSubjectUncrop,
  'MVEx_SubjectCropParallel': MVExSubjectCropParallel,
  'MVEx_SubjectUncrop': MVExSubjectUncrop,

  // NKD Nodes
  'NKDMaskOps': NKDMaskOps,
  'NKDMaskOpsLean': NKDMaskOpsLean,
  'NKDAVLatentPreencoded': NKDAVLatentPreencoded,

  // ComfyUI-MiniMaxH3-Easy. The remaining four nodes only take links, so they
  // render as plain immutable nodes.
  'MiniMaxH3Easy': MiniMaxH3Easy,
  'MiniMaxH3EasyLoader': MiniMaxH3EasyLoader,
  'MiniMaxH3EasyMediaBridge': MiniMaxH3EasyMediaBridge,
  'MiniMaxH3EasyModelAdapter': ImmutableNode,
  'MiniMaxH3EasyOutput': ImmutableNode,
  'MiniMaxH3EasyAspectRatio': ImmutableNode,
  'MiniMaxH3EasySecondPassConditioning': ImmutableNode,
  // add more node types here
};

// get node component function
export function getNodeComponent(classType: string): ComponentType<NodeContentProps> {
  return nodeComponentMap[classType] || UnknownNode;
}
