/* eslint-disable import/first -- the stand-ins must be declared before the modules that import them */
/**
 * The cards for the simple node classes in the RTX workflows, built from the
 * server's own definitions (the fixture) on fake nodes. SchemaNode is replaced
 * by a stand-in that keeps its props, so each test reads which fields a card
 * shows, under which titles, in the main list or Advanced.
 */
import type { SchemaFieldDef } from '@/features/comfy-node/utils/schema-fields';
import { fieldInputKeys, partitionFields } from '@/features/comfy-node/utils/schema-fields';
import type { Node } from '@/features/workflow/types';
import { resolveInputSpec } from '@/services/node-schema';
import { ComponentType, createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { fakeNode, rtxSchema } from '../../../fixtures/rtx-nodes';

const mockSchemaNode = jest.fn();
const mockUpdateNodeInput = jest.fn();
const mockUpdateNodeInputs = jest.fn();
/** A stand-in host element that keeps its props. */
function mockLeaf(name: string) {
  return function MockLeaf(props: any) {
    const { createElement: h } = jest.requireActual('react');
    return h(name, props, props.children);
  };
}

jest.mock('@/features/comfy-node/components/node/common/schema-node', () => ({
  __esModule: true,
  default: (props: any) => {
    mockSchemaNode(props);
    return props.header?.(null) ?? null;
  },
}));
jest.mock('@/hooks/use-node-schema', () => ({
  useNodeSchema: (_serverId: string, classType: string) =>
    jest.requireActual('../../../fixtures/rtx-nodes').rtxSchema(classType),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: (state: unknown) => unknown) =>
    select({ updateNodeInput: mockUpdateNodeInput, updateNodeInputs: mockUpdateNodeInputs }),
}));
jest.mock('@/features/comfy-node/components/node/common/base-node', () => ({
  __esModule: true,
  default: ({ children }: any) => children,
}));
jest.mock('@/features/comfy-node/components/node/common/seed-control', () => ({
  __esModule: true,
  default: mockLeaf('SeedControl'),
}));
jest.mock('@/features/comfy-node/components/node/common/prompt-field', () => ({
  __esModule: true,
  default: mockLeaf('PromptField'),
}));
jest.mock('@/features/comfy-node/components/node/common/server-video-field', () => ({
  __esModule: true,
  default: mockLeaf('ServerVideoField'),
}));
jest.mock('@/features/comfy-node/components/node/common/sub-item', () => ({
  __esModule: true,
  default: mockLeaf('SubItem'),
}));
jest.mock('@/features/comfy-node/components/node/types/base/load-image', () => ({
  __esModule: true,
  default: mockLeaf('LoadImage'),
}));
jest.mock('@/features/comfy-node/components/node/types/rgthree/power-lora-rows', () => ({
  __esModule: true,
  default: mockLeaf('PowerLoraRows'),
}));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: mockLeaf('OptionSelector') }));
jest.mock('@/components/ui/input', () => ({ Input: mockLeaf('Input'), InputField: mockLeaf('InputField') }));
jest.mock('@/components/ui/design-system/primitives', () => ({ Copy: mockLeaf('Copy') }));

import AIOPromptEnhancer from '@/features/comfy-node/components/node/types/aio-prompt-enhancer/aio-prompt-enhancer';
import BlockSparseAttention from '@/features/comfy-node/components/node/types/base/block-sparse-attention';
import ComfySwitchNode from '@/features/comfy-node/components/node/types/base/comfy-switch-node';
import CustomCombo from '@/features/comfy-node/components/node/types/base/custom-combo';
import EmptyImage from '@/features/comfy-node/components/node/types/base/empty-image';
import ImageBlend from '@/features/comfy-node/components/node/types/base/image-blend';
import ImageCompositeMasked from '@/features/comfy-node/components/node/types/base/image-composite-masked';
import ImageFromBatch from '@/features/comfy-node/components/node/types/base/image-from-batch';
import ImageToMask from '@/features/comfy-node/components/node/types/base/image-to-mask';
import MaskComposite from '@/features/comfy-node/components/node/types/base/mask-composite';
import PrimitiveBoolean from '@/features/comfy-node/components/node/types/base/primitive-boolean';
import PrimitiveFloat from '@/features/comfy-node/components/node/types/base/primitive-float';
import PrimitiveString from '@/features/comfy-node/components/node/types/base/primitive-string';
import HaltExecution from '@/features/comfy-node/components/node/types/control-flow-utils/halt-execution';
import H3PowerLoraStack from '@/features/comfy-node/components/node/types/h3-power-lora-stack/h3-power-lora-stack';
import LokkenVideoPostProcessing from '@/features/comfy-node/components/node/types/lokken/lokken-video-post-processing';
import {
  MiniMaxMarginPxToScale,
  MiniMaxPxToCropPx,
  MiniMaxScaleBoxes,
} from '@/features/comfy-node/components/node/types/minimax-h3/minimax-crop-helpers';
import MiniMaxH3AddGuide from '@/features/comfy-node/components/node/types/minimax-h3/minimax-h3-add-guide';
import MiniMaxLoadImageOptional from '@/features/comfy-node/components/node/types/minimax-h3/minimax-load-image-optional';
import MiniMaxLoadVideoOptional from '@/features/comfy-node/components/node/types/minimax-h3/minimax-load-video-optional';
import MinimaxH3LatentUpscaler3D from '@/features/comfy-node/components/node/types/minimax-h3-latent-upscaler/minimax-h3-latent-upscaler-3d';
import ExclusionMaskStrength from '@/features/comfy-node/components/node/types/minimax-swap-tools/exclusion-mask-strength';
import ExclusionMaskSwitch from '@/features/comfy-node/components/node/types/minimax-swap-tools/exclusion-mask-switch';
import SAM3OptionalExclusion from '@/features/comfy-node/components/node/types/minimax-swap-tools/sam3-optional-exclusion';
import RTXVideoSuperResolution, {
  rtxQualityLabel,
} from '@/features/comfy-node/components/node/types/nvidia-vfx/rtx-video-super-resolution';
import RgthreeSeed from '@/features/comfy-node/components/node/types/rgthree/seed';

type Card = ComponentType<{ node: Node; serverId: string; workflowId: string }>;

beforeEach(() => {
  mockSchemaNode.mockClear();
  mockUpdateNodeInput.mockClear();
  mockUpdateNodeInputs.mockClear();
});

function render(Card: Card, node: Node) {
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(createElement(Card, { node, serverId: 'server', workflowId: 'workflow' }));
  });
  return tree;
}

/** The fields a SchemaNode card shows for `node`, split as SchemaNode splits them. */
function fieldsOf(Card: Card, node: Node) {
  render(Card, node);
  const fields: SchemaFieldDef[] = mockSchemaNode.mock.lastCall[0].fields;
  const { main, advanced } = partitionFields(fields, rtxSchema(node.class_type), node.inputs);
  const titles = (list: SchemaFieldDef[]) => list.map((field) => field.pairedWith?.rowTitle ?? field.title);
  return { fields, main: titles(main), advanced: titles(advanced), byKey: new Map(fields.map((f) => [f.inputKey, f])) };
}

/** Widgets each card leaves out on purpose. */
const SCHEMA_CARDS: [string, Card, string[]][] = [
  ['PrimitiveBoolean', PrimitiveBoolean, []],
  ['PrimitiveFloat', PrimitiveFloat, []],
  ['FloatConstant', PrimitiveFloat, []],
  ['PrimitiveString', PrimitiveString, []],
  ['ComfySwitchNode', ComfySwitchNode, []],
  ['MaskComposite', MaskComposite, []],
  ['ImageToMask', ImageToMask, []],
  ['ImageBlend', ImageBlend, []],
  ['ImageCompositeMasked', ImageCompositeMasked, []],
  ['ImageFromBatch', ImageFromBatch, []],
  ['EmptyImage', EmptyImage, []],
  ['HaltExecution', HaltExecution, []],
  ['ExclusionMaskStrength', ExclusionMaskStrength, []],
  ['ExclusionMaskSwitch', ExclusionMaskSwitch, []],
  ['SAM3OptionalExclusion', SAM3OptionalExclusion, []],
  ['MiniMaxScaleBoxes', MiniMaxScaleBoxes, []],
  ['MiniMaxMarginPxToScale', MiniMaxMarginPxToScale, []],
  ['MiniMaxPxToCropPx', MiniMaxPxToCropPx, []],
  ['MiniMaxH3AddGuide', MiniMaxH3AddGuide, []],
  // The file is the header's video tile.
  ['MiniMaxLoadVideoOptional', MiniMaxLoadVideoOptional, ['file']],
  ['MinimaxH3LatentUpscaler3D', MinimaxH3LatentUpscaler3D, []],
  ['BlockSparseAttention', BlockSparseAttention, []],
  ['H3PowerLoraStack', H3PowerLoraStack, []],
  ['RTXVideoSuperResolution', RTXVideoSuperResolution, []],
  ['LokkenVideoPostProcessing', LokkenVideoPostProcessing, []],
  ['AIOPromptEnhancer', AIOPromptEnhancer, []],
];

describe.each(SCHEMA_CARDS)('%s', (classType, Card, omitted) => {
  const node = fakeNode(classType);
  const schema = rtxSchema(classType);

  it('shows every widget the server declares, under a sentence-case title', () => {
    const { fields } = fieldsOf(Card, node);
    const shown = new Set(fields.flatMap(fieldInputKeys));
    const widgets = Object.keys(node.inputs).filter((key) => !Array.isArray(node.inputs[key]));
    expect(widgets.filter((key) => !shown.has(key) && !omitted.includes(key))).toEqual([]);
    for (const field of fields) {
      for (const title of [field.title, field.pairedWith?.title, field.pairedWith?.rowTitle]) {
        if (title === undefined) continue;
        expect(title).not.toMatch(/_/);
        expect(title).toMatch(/^([A-Z0-9]|adaLN)/);
      }
    }
  });

  it('names only inputs the server knows, with a fallback of the same kind', () => {
    const { fields } = fieldsOf(Card, node);
    for (const field of fields) {
      const spec = resolveInputSpec(schema, field.inputKey, node.inputs);
      if (!spec && field.inputKey.includes('.')) continue; // another option's child
      expect([field.inputKey, spec === undefined]).toEqual([field.inputKey, false]);
      if (spec!.kind === 'link') continue; // a socket the card explains when wired
      const numeric = (kind: string) => kind === 'int' || kind === 'float';
      const same = spec!.kind === field.fallback.kind || (numeric(spec!.kind) && numeric(field.fallback.kind));
      expect([field.inputKey, same]).toEqual([field.inputKey, true]);
    }
  });
});

describe('primitives and switches', () => {
  it('passes a switch through to the shared boolean row, and a halt method as two named choices', () => {
    expect(fieldsOf(ComfySwitchNode, fakeNode('ComfySwitchNode')).main).toEqual(['Switch']);
    const halt = fieldsOf(HaltExecution, fakeNode('HaltExecution'));
    expect(halt.main).toEqual(['Disabled', 'Method', 'Clear the queue', 'Alert when it halts']);
    expect(halt.byKey.get('method')?.labels).toEqual({ false: 'Cancel prompt', true: 'Block execution' });
  });

  it('hides how a disabled halt would stop', () => {
    expect(fieldsOf(HaltExecution, fakeNode('HaltExecution', { disable: true })).main).toEqual(['Disabled']);
  });

  it('gives Empty Image a size row and a colour value', () => {
    const { main, byKey } = fieldsOf(EmptyImage, fakeNode('EmptyImage'));
    expect(main).toEqual(['Width × Height (px)', 'Color', 'Images']);
    expect(rtxSchema('EmptyImage').inputs.color).toMatchObject({ kind: 'int', display: 'color' });
    expect(byKey.get('color')?.fallback).toMatchObject({ display: 'color' });
  });

  it('pairs a paste offset into one X, Y row', () => {
    expect(fieldsOf(MaskComposite, fakeNode('MaskComposite')).main).toEqual(['Operation', 'X, Y offset (px)']);
    expect(fieldsOf(ImageCompositeMasked, fakeNode('ImageCompositeMasked')).main).toEqual([
      'X, Y offset (px)',
      'Resize source to destination',
    ]);
  });
});

describe('Seed (rgthree)', () => {
  it('is the shared seed control, capped at the node’s own ceiling', () => {
    const tree = render(RgthreeSeed, fakeNode('Seed (rgthree)', { seed: 42 }));
    const seed = tree.root.findByType('SeedControl' as never);
    expect(seed.props).toMatchObject({ inputKey: 'seed', max: 1125899906842624 });
  });
});

describe('Custom Combo', () => {
  it('offers the options the workflow defines and keeps INDEX in step', () => {
    const node = fakeNode('CustomCombo', { choice: 'b', option1: 'a', option2: 'b', option3: '', index: 1 });
    const tree = render(CustomCombo, node);
    const selector = tree.root.findByType('OptionSelector' as never);
    expect(selector.props.options.map((option: { value: string }) => option.value)).toEqual(['a', 'b']);
    act(() => selector.props.onChange('a'));
    expect(mockUpdateNodeInputs).toHaveBeenCalledWith('workflow', [
      { nodeId: '7', inputKey: 'choice', value: 'a' },
      { nodeId: '7', inputKey: 'index', value: 0 },
    ]);
  });

  it('falls back to text when the workflow lists no options', () => {
    const tree = render(CustomCombo, fakeNode('CustomCombo', { choice: 'free text' }));
    expect(tree.root.findAllByType('OptionSelector' as never)).toHaveLength(0);
    expect(tree.root.findByType('InputField' as never).props.value).toBe('free text');
  });
});

describe('optional loaders', () => {
  it('treat `none` as no file', () => {
    const image = render(MiniMaxLoadImageOptional as Card, fakeNode('MiniMaxLoadImageOptional'));
    expect(image.root.findByType('LoadImage' as never).props.emptyValue).toBe('none');

    const node = fakeNode('MiniMaxLoadVideoOptional');
    expect(node.inputs).toMatchObject({ file: 'none', max_seconds: 15 });
    const video = render(MiniMaxLoadVideoOptional, node);
    expect(video.root.findByType('ServerVideoField' as never).props).toMatchObject({
      inputKey: 'file',
      emptyValue: 'none',
    });
    expect(fieldsOf(MiniMaxLoadVideoOptional, node).main).toEqual(['Max length (s)']);
  });
});

describe('model and patch nodes', () => {
  it('upscaler: switching the size mode swaps its inputs in one write', () => {
    const node = fakeNode('MinimaxH3LatentUpscaler3D');
    const { main, advanced, byKey } = fieldsOf(MinimaxH3LatentUpscaler3D, node);
    expect(main).toEqual(['Upscale model', 'Size by', 'Scale (×)', 'Temporal chunking']);
    expect(advanced).toEqual(['Align to (px)', 'Unload after use', 'Device', 'Precision']);

    act(() => byKey.get('mode')!.onChange!('target dimensions'));
    expect(mockUpdateNodeInputs).toHaveBeenCalledWith(
      'workflow',
      expect.arrayContaining([
        { nodeId: '7', inputKey: 'mode', value: 'target dimensions' },
        { nodeId: '7', inputKey: 'mode.scale', value: undefined },
        { nodeId: '7', inputKey: 'mode.width', value: 1280 },
        { nodeId: '7', inputKey: 'mode.height', value: 704 },
      ]),
    );
    const sized = fakeNode('MinimaxH3LatentUpscaler3D', {
      mode: 'target dimensions',
      'mode.scale': undefined,
      'mode.width': 1280,
      'mode.height': 704,
    });
    expect(fieldsOf(MinimaxH3LatentUpscaler3D, sized).main).toContain('Width × Height (px)');
  });

  it('sparse attention: the method’s own setting, tuning under Advanced', () => {
    const { main, advanced } = fieldsOf(BlockSparseAttention, fakeNode('BlockSparseAttention'));
    expect(main).toEqual(['Method', 'Threshold τ (sigmas)', 'Start percent', 'End percent']);
    expect(advanced).toEqual([
      'Dense blocks',
      'Min tokens',
      'Extra tokens (0 = off)',
      'Sink conditioning',
      'Verbose log',
    ]);
  });

  it('RTX super resolution: denoise and deblur drop the resize settings', () => {
    const scaled = fieldsOf(RTXVideoSuperResolution, fakeNode('RTXVideoSuperResolution'));
    expect(scaled.main).toEqual(['Quality', 'Resize by', 'Scale (×)', 'Strength']);
    expect(scaled.advanced).toEqual(['Pixel encoding']);
    const both = { 'resize_type.width': 1920, 'resize_type.height': 1080, 'resize_type.scale': 2 };
    const form = (resize_type: string) =>
      fieldsOf(RTXVideoSuperResolution, fakeNode('RTXVideoSuperResolution', { ...both, resize_type })).main;
    expect(form('scale by multiplier')).toEqual(scaled.main);
    expect(form('target dimensions')).toEqual(['Quality', 'Resize by', 'Width × Height (px)', 'Strength']);
    const denoise = fieldsOf(RTXVideoSuperResolution, fakeNode('RTXVideoSuperResolution', { quality: 'DENOISE_HIGH' }));
    expect(denoise.main).toEqual(['Quality', 'Strength']);
    expect(denoise.byKey.get('quality')?.hint).toBeTruthy();
    expect(rtxQualityLabel('HIGHBITRATE_ULTRA')).toBe('High bitrate ultra');
    expect(rtxQualityLabel('BICUBIC')).toBe('Bicubic');
  });

  it('H3 Power LoRA Stack: the rgthree rows, patch settings under Advanced', () => {
    const node = fakeNode('H3PowerLoraStack', { lora_1: { on: true, lora: 'fake.safetensors', strength: 1 } });
    const tree = render(H3PowerLoraStack, node);
    expect(tree.root.findAllByType('PowerLoraRows' as never)).toHaveLength(1);
    const { main, advanced } = fieldsOf(H3PowerLoraStack, node);
    expect(main).toEqual([]);
    expect(advanced).toEqual(['Quantized layers', 'adaLN port']);
  });

  it('Lokken: each stage’s settings follow its switch', () => {
    const all = fieldsOf(LokkenVideoPostProcessing, fakeNode('LokkenVideoPostProcessing'));
    expect(all.main).toEqual([
      'Upscale',
      'Scale (×)',
      'Interpolate frames',
      'Source frame rate (fps)',
      'Interpolate by (×)',
      'Film grain',
      'Grain intensity',
      'Saturation mix',
      'Compress (H.264)',
      'CRF',
    ]);
    expect(all.advanced).toEqual([
      'Upscale method',
      'Dual-pass RIFE',
      'Encoder preset',
      'H.264 profile',
      'Frames per batch',
    ]);
    const off = fieldsOf(
      LokkenVideoPostProcessing,
      fakeNode('LokkenVideoPostProcessing', {
        upscale: false,
        interpolate: false,
        grain: false,
        compress: false,
        batching_mode: 'custom',
      }),
    );
    expect(off.main).toEqual(['Upscale', 'Interpolate frames', 'Film grain', 'Compress (H.264)']);
    expect(off.advanced).toEqual(['Saturation mix', 'Frames per batch', 'Custom batch size (frames)']);
  });
});

describe('AIO Prompt Enhancer', () => {
  it('keeps the endpoint beside the model and the key masked', () => {
    // `prompt` is a `forceInput` socket, so a workflow has it wired.
    const node = fakeNode('AIOPromptEnhancer', { prompt: ['3', 0] });
    const { main, advanced, byKey } = fieldsOf(AIOPromptEnhancer, node);
    expect(main).toEqual([
      'Prompt',
      'API format',
      'Base URL',
      'API key',
      'Model',
      'Preset',
      'Reasoning effort',
      'Temperature',
    ]);
    expect(advanced).toEqual(['Image max side (px, 0 = original)', 'Timeout (s)']);
    expect(byKey.get('api_key')).toMatchObject({ secure: true });
  });

  it('drops the endpoint and key for a ComfyUI text model', () => {
    const { main, advanced } = fieldsOf(
      AIOPromptEnhancer,
      fakeNode('AIOPromptEnhancer', { api_format: 'comfy_local' }),
    );
    expect(main).toContain('API format');
    expect(main).not.toContain('Base URL');
    expect(main).not.toContain('API key');
    expect(advanced).toEqual(['Image max side (px, 0 = original)', 'Timeout (s)']);
  });

  it('edits a literal prompt in the prompt field', () => {
    const node = fakeNode('AIOPromptEnhancer', { prompt: 'a fake prompt' });
    const tree = render(AIOPromptEnhancer, node);
    expect(tree.root.findByType('PromptField' as never).props).toMatchObject({ inputKey: 'prompt' });
    expect(fieldsOf(AIOPromptEnhancer, node).main).not.toContain('Prompt');
  });

  it('shows the wired system prompt only for the custom preset', () => {
    const custom = fakeNode('AIOPromptEnhancer', { preset: 'custom (system_prompt input)', system_prompt: ['3', 0] });
    expect(fieldsOf(AIOPromptEnhancer, custom).main).toContain('System prompt');
    const preset = fakeNode('AIOPromptEnhancer', { preset: 'none (no system prompt)', system_prompt: ['3', 0] });
    expect(fieldsOf(AIOPromptEnhancer, preset).main).not.toContain('System prompt');
  });
});
