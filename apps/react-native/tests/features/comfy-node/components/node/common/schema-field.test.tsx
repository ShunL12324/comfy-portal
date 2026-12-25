/* eslint-disable import/first -- the stand-ins must be declared before the modules that import them */
/**
 * SchemaField draws a boolean the node names both states of as two segments,
 * and an INT colour as a colour value; everything else as before.
 */
import type { FieldSpec } from '@/features/comfy-node/utils/schema-inputs';
import type { Node } from '@/features/workflow/types';
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { rtxSchema } from '../../../fixtures/rtx-nodes';

const mockUpdateNodeInput = jest.fn();

/** A stand-in host element that keeps its props. */
function mockLeaf(name: string) {
  return function MockLeaf(props: any) {
    const { createElement: h } = jest.requireActual('react');
    return h(name, props, props.children, props.rightComponent);
  };
}

jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: (state: unknown) => unknown) => select({ updateNodeInput: mockUpdateNodeInput }),
}));
jest.mock('@/components/common/selectors/model', () => ({ ModelSelector: mockLeaf('ModelSelector') }));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: mockLeaf('OptionSelector') }));
jest.mock('@/components/ui/design-system/native-controls', () => ({
  NativeSegments: mockLeaf('NativeSegments'),
  NativeSwitch: mockLeaf('NativeSwitch'),
}));
jest.mock('@/components/ui/design-system/primitives', () => ({ useDesign: () => ({}), Copy: mockLeaf('Copy') }));
jest.mock('@/components/ui/input', () => ({ Input: mockLeaf('Input'), InputField: mockLeaf('InputField') }));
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

import SchemaField from '@/features/comfy-node/components/node/common/schema-field';

function render(classType: string, inputs: Node['inputs'], inputKey: string, fallback: FieldSpec, extra = {}) {
  const node: Node = { id: '7', class_type: classType, inputs, _meta: undefined };
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      createElement(SchemaField, {
        node,
        workflowId: 'workflow',
        serverId: 'server',
        schema: rtxSchema(classType),
        inputKey,
        title: 'Title',
        fallback,
        ...extra,
      }),
    );
  });
  return tree;
}

beforeEach(() => mockUpdateNodeInput.mockClear());

it("draws a boolean with the node's own state names as two segments", () => {
  const tree = render('HaltExecution', { method: false }, 'method', { kind: 'boolean' });
  const segments = tree.root.findByType('NativeSegments' as never);
  expect(segments.props).toMatchObject({ options: ['Cancel Prompt', 'Block Execution'], value: 'Cancel Prompt' });
  act(() => segments.props.onChange('Block Execution'));
  expect(mockUpdateNodeInput).toHaveBeenCalledWith('workflow', '7', 'method', true);
});

it("prefers the editor's state names over the server's", () => {
  const labels = { false: 'Cancel prompt', true: 'Block execution' };
  const tree = render('HaltExecution', { method: true }, 'method', { kind: 'boolean' }, { labels });
  expect(tree.root.findByType('NativeSegments' as never).props).toMatchObject({
    options: ['Cancel prompt', 'Block execution'],
    value: 'Block execution',
  });
});

it('keeps the switch for a boolean without state names', () => {
  const tree = render('HaltExecution', { clear_queue: true }, 'clear_queue', { kind: 'boolean' });
  expect(tree.root.findAllByType('NativeSegments' as never)).toHaveLength(0);
  expect(tree.root.findByType('NativeSwitch' as never).props.value).toBe(true);
});

it('draws an INT colour as a colour value, not a number', () => {
  const tree = render('EmptyImage', { color: 0xff8800 }, 'color', { kind: 'int', min: 0, max: 0xffffff });
  expect(tree.root.findAllByType('NumberField' as never)).toHaveLength(0);
  const color = tree.root.findByType('ColorField' as never);
  expect(color.props.value).toBe(0xff8800);
  act(() => color.props.onChange(0x000000));
  expect(mockUpdateNodeInput).toHaveBeenCalledWith('workflow', '7', 'color', 0);
});
