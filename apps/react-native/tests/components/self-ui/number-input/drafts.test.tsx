import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { NumberInput } from '@/components/self-ui/number-input';
import { NumericDraftContext } from '@/components/self-ui/number-input/use-numeric-draft';
import { NumberSlider, type NumberSliderHandle } from '@/components/self-ui/slider';
import LatentSizeField from '@/features/comfy-node/components/node/common/latent-size-field';
import { CORE_NUMBER_SPECS } from '@/features/comfy-node/components/node/types/base/core-number-specs';

const mockWrite = jest.fn();
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: (s: unknown) => unknown) =>
    select({ updateNodeInput: mockWrite, updateNodeInputs: mockWrite }),
}));
jest.mock('@/features/comfy-node/components/node/common/paired-number-field', () => 'Paired');
jest.mock('@/services/node-schema', () => ({ resolveInputSpec: () => undefined }));
jest.mock('@/components/ui/input', () => ({ Input: 'Input', InputField: 'Field' }));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/design-system/control-density', () => ({ useCompactControls: () => false }));
jest.mock('@/components/ui/design-system/field-chrome', () => ({
  FieldWell: 'FieldWell',
  FieldDivider: 'FieldDivider',
  FIELD_EDGE: 1,
  fieldEdge: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-feedback', () => ({ usePressFeedback: () => ({}) }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/native-controls', () => ({ NativeSegments: 'Mode' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ open, children, onClose }: { open: boolean; children: React.ReactNode; onClose: () => void }) =>
    open ? (
      <>
        {children}
        <button data-cancel onClick={onClose} />
      </>
    ) : null,
  SheetActions: 'SheetActions',
}));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ SheetAwareTextInput: 'Readout' }));
jest.mock('@react-native-community/slider', () => 'Track');
jest.mock('@/constants/icons', () => ({
  Maximize2: 'Canvas',
  ArrowLeftRight: 'Swap',
  Minus: 'Minus',
  Plus: 'Plus',
  ChevronRight: 'ChevronRight',
}));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));

test('Resolution keeps an unblurred width local and discards it on Cancel', () => {
  const pending = new Set<() => void>();
  let ui!: ReactTestRenderer;
  act(() => {
    ui = create(
      <NumericDraftContext.Provider value={{ pending, isCurrent: () => true }}>
        <LatentSizeField
          node={{ id: '48', class_type: 'EmptyLatentImage', _meta: undefined, inputs: { width: 512, height: 512 } }}
          serverId="s"
          workflowId="w"
          schema={null}
          fallback={CORE_NUMBER_SPECS.EmptyLatentImage}
        />
      </NumericDraftContext.Provider>,
    );
  });
  const open = () => act(() => ui.root.findByProps({ testID: 'latent-size-row' }).props.onPress());
  const width = () => ui.root.findAllByType('Field' as never)[0].props;
  open();
  act(() => {
    width().onChangeText('768');
  });
  expect(width().value).toBe('768');
  expect(pending.size).toBe(0);
  act(() => ui.root.findByProps({ 'data-cancel': true }).props.onClick());
  open();
  expect(width().value).toBe('512');
  act(() => ui.unmount());
  expect(mockWrite).not.toHaveBeenCalled();
});

test('the Settings temperature can be read while typing but dismissing does not apply it', () => {
  const slider = createRef<NumberSliderHandle>();
  const save = jest.fn();
  let ui!: ReactTestRenderer;
  act(() => {
    ui = create(
      <NumberSlider
        ref={slider}
        value={0.7}
        onChange={save}
        minValue={0}
        maxValue={2}
        step={0.1}
        showButtons={false}
      />,
    );
  });
  const input = ui.root.findByType('Readout' as never).props;
  act(() => {
    input.onFocus();
    input.onChangeText('1.24');
    expect(slider.current?.readValue()).toBe(1.2);
  });
  act(() => ui.unmount());
  expect(save).not.toHaveBeenCalled();
});

test('an input removed before any keystrokes cannot publish a late native text or blur event', () => {
  let ui!: ReactTestRenderer;
  const write = jest.fn();
  act(() => {
    ui = create(<NumberInput value={24} onChange={write} />);
  });
  const field = ui.root.findByType('Field' as never).props;
  act(() => ui.unmount());
  act(() => {
    field.onChangeText('91');
    field.onBlur();
  });
  expect(write).not.toHaveBeenCalled();
});

test('a tap on + uses the last typed value even within the same event batch', () => {
  let ui!: ReactTestRenderer;
  const write = jest.fn();
  act(() => {
    ui = create(<NumberInput value={24} onChange={write} />);
  });
  const field = ui.root.findByType('Field' as never).props;
  act(() => {
    field.onFocus();
    field.onChangeText('30');
    ui.root.findByProps({ label: 'Increase value' }).props.onPress();
    field.onBlur();
  });
  act(() => ui.unmount());
  expect(write).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledWith(31);
});
