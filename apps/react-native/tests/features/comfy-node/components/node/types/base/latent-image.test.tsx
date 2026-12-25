/* eslint-disable import/first -- the stand-ins must be declared before the modules that import them */
/**
 * Both latent editors: presets the server's ranges accept, the paired Width × Height fields on the server's
 * spec, nothing written on open, and a linked or missing side explained instead of edited.
 */
import type { Node } from '@/features/workflow/types';
import { NodeSchema, normalizeSchema } from '@/services/node-schema';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

const mockUpdateNodeInput = jest.fn();
let mockSchema: NodeSchema | null = null;

function mockLeaf(name: string) {
  return function MockLeaf(props: any) {
    const { createElement: h } = jest.requireActual('react');
    return h(name, props, props.children);
  };
}

jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: (state: unknown) => unknown) => select({ updateNodeInputs: mockUpdateNodeInput }),
}));
jest.mock('@/hooks/use-node-schema', () => ({ useNodeSchema: () => mockSchema }));
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/components/ui/icon', () => ({ Icon: mockLeaf('Icon') }));
jest.mock('@/components/ui/pressable', () => ({ Pressable: mockLeaf('Pressable') }));
jest.mock('@/components/self-ui/number-input', () => ({ NumberInput: mockLeaf('NumberInput') }));
jest.mock('@/components/common/selectors/model', () => ({ ModelSelector: mockLeaf('ModelSelector') }));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: mockLeaf('OptionSelector') }));
jest.mock('@/components/ui/design-system/native-controls', () => ({
  NativeSegments: mockLeaf('NativeSegments'),
  NativeSwitch: mockLeaf('NativeSwitch'),
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: mockLeaf('Copy'),
  Action: mockLeaf('Action'),
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: mockLeaf('PressSurface') }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  // The sheet's content exists only while it is open, as the real Sheet mounts on opening.
  Sheet: (props: any) => {
    const { createElement: h } = jest.requireActual('react');
    return props.open ? h('Sheet', props, props.children) : null;
  },
  SheetActions: mockLeaf('SheetActions'),
}));
jest.mock('@/components/ui/input', () => ({ Input: mockLeaf('Input'), InputField: mockLeaf('InputField') }));
jest.mock('@/features/comfy-node/components/node/common/base-node', () => ({
  __esModule: true,
  default: ({ children }: any) => children,
}));
jest.mock('@/features/comfy-node/components/node/common/sub-item', () => ({
  __esModule: true,
  default: mockLeaf('SubItem'),
}));
jest.mock('@/features/comfy-node/components/node/common/number-field', () => ({
  __esModule: true,
  default: mockLeaf('NumberField'),
}));
jest.mock('@/features/comfy-node/components/node/common/prompt-field', () => ({
  __esModule: true,
  default: mockLeaf('PromptField'),
}));
jest.mock('@/features/comfy-node/components/node/common/color-field', () => ({
  __esModule: true,
  default: mockLeaf('ColorField'),
}));

import EmptyLatentImage from '@/features/comfy-node/components/node/types/base/empty-latent-image';
import EmptySD3LatentImage from '@/features/comfy-node/components/node/types/base/empty-sd3-latent-image';

const EDITORS = [
  ['EmptyLatentImage', EmptyLatentImage, 8],
  ['EmptySD3LatentImage', EmptySD3LatentImage, 16],
] as const;

function schemaWith(max: number, step: number) {
  return normalizeSchema({
    input: {
      required: {
        width: ['INT', { default: 1024, min: 16, max, step }],
        height: ['INT', { default: 1024, min: 16, max, step }],
        batch_size: ['INT', { default: 1, min: 1, max: 4096 }],
      },
    },
  });
}

function render(component: (props: any) => any, classType: string, inputs: Node['inputs']) {
  const node: Node = { id: '5', class_type: classType, inputs, _meta: undefined };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(createElement(component, { node, serverId: 'server', workflowId: 'workflow' }));
  });
  return tree;
}

const byId = (tree: ReactTestRenderer, testID: string) => tree.root.findByProps({ testID }).props;
const inputs = (tree: ReactTestRenderer) => tree.root.findAllByType('InputField' as never).map((n) => n.props.value);
const press = (tree: ReactTestRenderer, id: string) => act(() => byId(tree, id).onPress());
const open = (tree: ReactTestRenderer) => press(tree, 'latent-size-row');
beforeEach(() => {
  mockUpdateNodeInput.mockReset();
  mockSchema = null;
});

describe.each(EDITORS)('%s', (name, Editor, step) => {
  const make = (width: unknown = 832, height: unknown = 1216) => render(Editor, name, { width, height, batch_size: 1 });

  it('opens a single row, edits a custom size and commits both axes together', () => {
    mockSchema = schemaWith(4096, step);
    const tree = make();
    expect(byId(tree, 'latent-size-row').accessibilityLabel).toBe('Canvas, 832 by 1216');
    expect(inputs(tree)).toEqual([]);
    open(tree);
    expect(inputs(tree)).toEqual(['832', '1216']);
    expect(mockUpdateNodeInput).not.toHaveBeenCalled();
    act(() => byId(tree, 'canvas-width').onChangeText('896'));
    press(tree, 'latent-size-swap');
    expect(inputs(tree)).toEqual(['1216', '896']);
    expect(mockUpdateNodeInput).not.toHaveBeenCalled();
    press(tree, 'latent-size-apply');
    expect(mockUpdateNodeInput).toHaveBeenCalledTimes(1);
    expect(mockUpdateNodeInput).toHaveBeenCalledWith('workflow', [
      { nodeId: '5', inputKey: 'width', value: 1216 },
      { nodeId: '5', inputKey: 'height', value: 896 },
    ]);
  });
  it('an invalid dimension is kept for correction, cancelling retains the custom size', () => {
    const tree = make();
    open(tree);
    act(() => byId(tree, 'canvas-width').onChangeText('17'));
    press(tree, 'latent-size-apply');
    expect(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children).toMatch(/^Width/);
    expect(inputs(tree)).toEqual(['17', '1216']);
    press(tree, 'canvas-preset-1:1');
    expect(inputs(tree)).toEqual(['1024', '1024']);
    expect(byId(tree, 'latent-size-swap').disabled).toBe(true);
    act(() => tree.root.findByType('Sheet' as never).props.onClose());
    open(tree);
    expect(inputs(tree)).toEqual(['832', '1216']);
    expect(mockUpdateNodeInput).not.toHaveBeenCalled();
  });
  it('shows all four ratios at rest, selecting 4:5 then swapping selects 5:4', () => {
    const tree = make(1024, 1280);
    open(tree);
    for (const label of ['4:5', '1:1', '5:4', '4:7'])
      expect(byId(tree, 'canvas-preset-' + label).accessibilityState.selected).toBe(label === '4:5');
    press(tree, 'latent-size-swap');
    expect(byId(tree, 'canvas-preset-5:4').accessibilityState.selected).toBe(true);
    press(tree, 'canvas-preset-1:1');
    press(tree, 'latent-size-apply');
    expect(mockUpdateNodeInput.mock.calls).toEqual([['workflow', [{ nodeId: '5', inputKey: 'height', value: 1024 }]]]);
  });
  it('ignores presets the server cannot run and allows valid smaller dimensions', () => {
    mockSchema = schemaWith(768, step);
    const tree = make(512, 512);
    open(tree);
    expect(tree.root.findAllByProps({ testID: 'canvas-preset-1:1' })).toHaveLength(0);
    act(() => byId(tree, 'canvas-width').onChangeText('1024'));
    press(tree, 'latent-size-apply');
    expect(mockUpdateNodeInput).not.toHaveBeenCalled();
    act(() => byId(tree, 'canvas-width').onChangeText('768'));
    press(tree, 'latent-size-apply');
    expect(mockUpdateNodeInput.mock.calls).toEqual([['workflow', [{ nodeId: '5', inputKey: 'width', value: 768 }]]]);
  });
  it.each([{ value: ['3', 0] }, { value: undefined }])('never writes a linked or absent side', ({ value }) => {
    const tree = render(Editor, name, { width: value, height: 1216, batch_size: 1 });
    expect(tree.root.findAllByProps({ testID: 'latent-size-row' })).toHaveLength(0);
    expect(mockUpdateNodeInput).not.toHaveBeenCalled();
  });
});
