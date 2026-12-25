/**
 * Which of the node classes in the owner's six RTX workflows have a card. The
 * fixture holds the 83 classes the server describes; the four UI-only ones
 * (notes, rgthree's relay and repeater) are never in `/object_info`.
 *
 * Read from `nodeComponentMap`'s source rather than by importing it: importing
 * every card loads the whole UI kit, which Jest can't run without the native
 * modules behind it.
 */
import { UI_ONLY_CLASSES } from '@/features/workflow/utils/run-prompt';
import { readFileSync } from 'fs';
import { join } from 'path';
import { RTX_CLASSES } from '../../../fixtures/rtx-nodes';

const source = readFileSync(
  join(__dirname, '../../../../../../src/features/comfy-node/components/node/types/index.ts'),
  'utf8',
);
const mapSource = source.slice(
  source.indexOf('export const nodeComponentMap'),
  source.indexOf('// get node component'),
);
/** Class type → the component it renders with. */
const mapped = new Map([...mapSource.matchAll(/^\s*'([^']+)': (\w+),$/gm)].map((match) => [match[1], match[2]]));

/** Designed elsewhere: preview and comparison output on the card. */
const LEFT_OUT = ['ImageCompare', 'ModelPreviewOverrideKJ'];

/** Nothing to set: every input is a socket. */
const LINK_ONLY = [
  'Any Switch (rgthree)',
  'GetImageSize',
  'LTXVConcatAVLatent',
  'LTXVSeparateAVLatent',
  'MaskToImage',
  'MiniMaxH3SPVAEDecode',
  'MiniMaxPadFrames',
  'VAEDecodeAudio',
  'VHS_VideoInfo',
];

/** Each class and its card, so a change of card shows up here as a reviewable diff. */
const CARDS: Record<string, string> = {
  AIOPromptEnhancer: 'AIOPromptEnhancer',
  BasicGuider: 'BasicGuider',
  BasicScheduler: 'BasicScheduler',
  BlockSparseAttention: 'BlockSparseAttention',
  CLIPLoader: 'CLIPLoader',
  CLIPTextEncode: 'CLIPTextEncode',
  CheckpointLoaderSimple: 'CheckpointLoaderSimple',
  ComfyMathExpression: 'ComfyMathExpression',
  ComfySwitchNode: 'ComfySwitchNode',
  CustomCombo: 'CustomCombo',
  EmptyImage: 'EmptyImage',
  EmptyLatentImage: 'EmptyLatentImage',
  ExclusionMaskStrength: 'ExclusionMaskStrength',
  ExclusionMaskSwitch: 'ExclusionMaskSwitch',
  FloatConstant: 'PrimitiveFloat',
  H3PowerLoraStack: 'H3PowerLoraStack',
  HaltExecution: 'HaltExecution',
  ImageBlend: 'ImageBlend',
  ImageCompositeMasked: 'ImageCompositeMasked',
  ImageFromBatch: 'ImageFromBatch',
  ImageScale: 'ImageScale',
  ImageScaleToTotalPixels: 'ImageScaleToTotalPixels',
  ImageToMask: 'ImageToMask',
  KSampler: 'KSampler',
  KSamplerSelect: 'KSamplerSelect',
  LoadImage: 'LoadImage',
  LokkenVideoPostProcessing: 'LokkenVideoPostProcessing',
  LoraLoaderModelOnly: 'LoraLoaderModelOnly',
  MVEx_SubjectCropParallel: 'MVExSubjectCropParallel',
  MVEx_SubjectUncrop: 'MVExSubjectUncrop',
  ManualSigmas: 'ManualSigmas',
  MaskComposite: 'MaskComposite',
  MiniMaxCropTarget: 'MiniMaxCropTarget',
  MiniMaxH3AdaptiveLoader: 'MiniMaxH3AdaptiveLoader',
  MiniMaxH3AddGuide: 'MiniMaxH3AddGuide',
  MiniMaxH3OptionalShift: 'MiniMaxH3OptionalShift',
  MiniMaxH3ReferenceToVideo: 'MiniMaxH3ReferenceToVideo',
  MiniMaxH3SigmaShift: 'MiniMaxH3SigmaShift',
  MiniMaxLoadImageOptional: 'MiniMaxLoadImageOptional',
  MiniMaxLoadVideoOptional: 'MiniMaxLoadVideoOptional',
  MiniMaxMarginPxToScale: 'MiniMaxMarginPxToScale',
  MiniMaxPxToCropPx: 'MiniMaxPxToCropPx',
  MiniMaxScaleBoxes: 'MiniMaxScaleBoxes',
  MiniMaxTrimFrames: 'MiniMaxTrimFrames',
  MiniMaxVideoEncodeCached: 'MiniMaxVideoEncodeCached',
  MinimaxH3LatentUpscaler3D: 'MinimaxH3LatentUpscaler3D',
  ModelAttentionBackend: 'ModelAttentionBackend',
  NKDAVLatentPreencoded: 'NKDAVLatentPreencoded',
  NKDMaskOps: 'NKDMaskOps',
  NKDMaskOpsLean: 'NKDMaskOpsLean',
  'Power Lora Loader (rgthree)': 'PowerLoraLoader',
  PreviewImage: 'PreviewImage',
  PrimitiveBoolean: 'PrimitiveBoolean',
  PrimitiveFloat: 'PrimitiveFloat',
  PrimitiveString: 'PrimitiveString',
  PrimitiveStringMultiline: 'PrimitiveStringMultiline',
  QwenImage21Cache: 'QwenImage21Cache',
  RTXVideoSuperResolution: 'RTXVideoSuperResolution',
  RandomNoise: 'RandomNoise',
  ResolutionSelector: 'ResolutionSelector',
  SAM3OptionalExclusion: 'SAM3OptionalExclusion',
  SAM3TemporalMask: 'SAM3TemporalMask',
  SamplerCustomAdvanced: 'SamplerCustomAdvanced',
  SaveImage: 'SaveImage',
  SaveVideo: 'SaveVideo',
  'Seed (rgthree)': 'RgthreeSeed',
  TextEncodeQwenImage21: 'TextEncodeQwenImage21',
  UNETLoader: 'UNETLoader',
  VAEDecode: 'VAEDecode',
  VAELoader: 'VAELoader',
  VHS_LoadVideoTrimSeek: 'VHSLoadVideoTrimSeek',
  VHS_VideoCombine: 'VHS_VideoCombine',
};

test('the fixture is the 83 classes the workflows use', () => {
  expect(RTX_CLASSES).toHaveLength(83);
  expect(mapped.size).toBeGreaterThan(100);
});

test('every class but the two preview nodes has a card; those stay on the generic editor', () => {
  const unmapped = [...RTX_CLASSES, ...UI_ONLY_CLASSES].filter((type) => !mapped.has(type));
  expect(unmapped.sort()).toEqual(LEFT_OUT);
});

test('link-only and UI-only classes render the immutable card', () => {
  for (const type of [...LINK_ONLY, ...UI_ONLY_CLASSES]) {
    expect([type, mapped.get(type)]).toEqual([type, 'ImmutableNode']);
  }
});

test('the other 72 have a purpose-built card', () => {
  const purposeBuilt = RTX_CLASSES.filter((type) => !LEFT_OUT.includes(type) && !LINK_ONLY.includes(type));
  expect(purposeBuilt).toHaveLength(72);
  expect(Object.fromEntries(purposeBuilt.map((type) => [type, mapped.get(type)]))).toEqual(CARDS);
});

test('flat and dynamic MVEx graphs use the same crop and position editors', () => {
  for (const suffix of ['SubjectCropParallel', 'SubjectUncrop']) {
    expect(mapped.get('MVEx' + suffix)).toBe('MVEx' + suffix);
    expect(mapped.get('MVEx_' + suffix)).toBe('MVEx' + suffix);
  }
});
