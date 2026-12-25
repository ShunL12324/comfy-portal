import type { ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Action, ActionRow, AppBarActionProvider } from '@/components/ui/design-system/primitives';
import { Button, ButtonText } from '@/components/ui/button';
import { CircleCheck, CircleX, Continue } from '@/constants/icons';
import { designColors, designTokens as t } from '@/constants/design-tokens';

let mockScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: 390, height: 844, scale: 3, fontScale: mockScale }),
}));
jest.mock('moti', () => ({}));
jest.mock('react-native-reanimated', () => ({}));
jest.mock('@/constants/icons', () => ({ CircleCheck: 'CircleCheck', CircleX: 'CircleX', Continue: 'Continue' }));
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => 'light' }));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/text', () => ({}));
jest.mock('@/components/ui/heading', () => ({}));
jest.mock('@/components/ui/button', () => ({ Button: 'Button', ButtonText: 'ButtonText' }));
jest.mock('@/components/ui/radio', () => ({}));
jest.mock('@/components/ui/input', () => ({}));
jest.mock('@/components/ui/textarea', () => ({}));
jest.mock('@/components/ui/spinner', () => ({ Spinner: 'Spinner' }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/sliding-selection', () => ({}));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => true }));

let tree: ReactTestRenderer | undefined;
function render(element: ReactElement) {
  act(() => {
    if (tree) tree.update(element);
    else tree = create(element);
  });
}
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  mockScale = 1;
});

const row = () => tree!.root.find((node) => !!node.props.onLayout && !!node.props.style?.flexDirection);
const layout = (width: number) =>
  row().props.onLayout({ nativeEvent: { layout: { width: width - 2 * t.layout.gutter } } });
const buttons = () => tree!.root.findAllByType(Button);
const measures = () => tree!.root.findAllByType(ButtonText).filter((node) => node.props.onLayout);
function measure(label: string, lines: number) {
  const copy = measures().find((node) => node.props.children === label)!;
  copy.props.onLayout({ nativeEvent: { layout: { height: copy.props.style.lineHeight * lines } } });
}

const testLabels = ['Test connection', 'Testing…', 'Connected', 'Retry test'];
const saveLabels = ['Save provider', 'Saving…', 'Saved'];
function provider(test: string, save = saveLabels[0]) {
  return (
    <ActionRow>
      <Action
        kind="secondary"
        fill
        label={test}
        reserve={testLabels}
        loading={test === 'Testing…'}
        icon={test === 'Connected' ? CircleCheck : test === 'Retry test' ? CircleX : undefined}
      >
        {test}
      </Action>
      <Action kind="primary" fill label={save} reserve={saveLabels} loading={save === 'Saving…'}>
        {save}
      </Action>
    </ActionRow>
  );
}

test('a reserved label is named for the visible action until its receipt replaces it', () => {
  for (const word of ['Save key', 'Checking…', 'Try again']) {
    render(
      <Action kind="primary" reserve={['Save key', 'Checking…', 'Try again']}>
        {word}
      </Action>,
    );
    expect(buttons()).toHaveLength(1);
    expect(buttons()[0].props.accessibilityLabel).toBe(word);
    expect(buttons()[0].props['aria-label']).toBe(word);
  }
});

test('current and reserved labels measure the actual icon space once, without extra touch or accessibility targets', () => {
  for (const test of [...testLabels, 'Checking now']) {
    render(provider(test));
    const labels = measures().map((node) => node.props.children);
    expect(labels.sort()).toEqual([...new Set([test, ...testLabels, ...saveLabels])].sort());
    expect(buttons()).toHaveLength(2);
    for (const button of buttons()) {
      const slot = button.findByProps({ testID: 'button-icon-slot' }).props.animate;
      expect(slot).toEqual({ width: t.icon.micro, marginRight: t.layout.iconLabel });
      for (const copy of button.findAllByType(ButtonText).filter((node) => node.props['aria-hidden'])) {
        expect(copy.props).toMatchObject({
          pointerEvents: 'none',
          accessible: false,
          accessibilityElementsHidden: true,
          importantForAccessibility: 'no-hide-descendants',
        });
        if (copy.props.onLayout) {
          expect(copy.props.style.left).toBe(button.props.style.paddingLeft + slot.width + slot.marginRight);
          expect(copy.props.style.right).toBe(button.props.style.paddingRight);
        }
      }
    }
  }
});

test('a longer reserved label reported before the first row layout keeps the primary action above every receipt', () => {
  render(provider('Testing…'));
  act(() => {
    measure('Testing…', 1);
    measure('Test connection', 2);
    layout(320);
  });
  const [testButton, primary] = buttons();
  for (const label of [...testLabels, 'Testing…', 'Test connection']) {
    render(provider(label));
    expect(row().props.style.flexDirection).toBe('column-reverse');
    expect(buttons()[0]).toBe(testButton);
    expect(buttons()[1]).toBe(primary);
    expect(primary.props.accessibilityLabel).toBe('Save provider');
    expect(testButton.props.accessibilityLabel).toBe(label);
    expect(measures()).toHaveLength(0);
  }
  act(() => layout(390));
  act(() => [...testLabels, ...saveLabels].forEach((text) => measure(text, 1)));
  expect(row().props.style.flexDirection).toBe('row');
  act(() => layout(320));
  act(() => measure('Test connection', 2));
  expect(row().props.style.flexDirection).toBe('column-reverse');
});

test('workflow Save changes reserves the spinner while Cancel uses its whole label width', () => {
  render(
    <ActionRow>
      <Action kind="secondary" fill>
        Cancel
      </Action>
      <Action kind="primary" fill loading reserve={['Saving…', 'Save changes']}>
        Saving…
      </Action>
    </ActionRow>,
  );
  act(() => layout(320));
  const [cancel, saving] = buttons();
  const [cancelMeasure] = measures();
  expect(cancelMeasure.props.style.left).toBe(cancel.props.style.paddingLeft);
  expect(saving.findByProps({ testID: 'button-icon-slot' }).props.animate.width).toBe(t.icon.micro);
  act(() => {
    measure('Cancel', 1);
    measure('Saving…', 1);
    measure('Save changes', 2);
  });
  expect(row().props.style.flexDirection).toBe('column-reverse');
  act(() => layout(320));
  expect(row().props.style.flexDirection).toBe('column-reverse');
  act(() => layout(390));
  expect(row().props.style.flexDirection).toBe('row');
});

test('a glyph previews a press, can cancel, and commits on the same button without changing its accessible name', () => {
  const show = (active: boolean) =>
    render(
      <Action label="Start editing" icon={Continue} iconActive={active}>
        Start editing
      </Action>,
    );
  show(false);
  const icon = tree!.root.findByType(Continue);
  const button = tree!.root.findByType(Button);
  expect(icon.props).toMatchObject({ active: false, pressed: false });
  act(() => button.props.onPressIn());
  expect(icon.props).toMatchObject({ active: false, pressed: true });
  act(() => button.props.onPressOut());
  expect(icon.props).toMatchObject({ active: false, pressed: false });
  show(true);
  expect(tree!.root.findByType(Continue)).toBe(icon);
  expect(icon.props).toMatchObject({ active: true, pressed: false });
  expect(button.props.accessibilityLabel).toBe('Start editing');
});

test('painted label space follows the surface, while a long commitment can grow past one line', () => {
  render(
    <>
      <Action kind="primary">Add workflow</Action>
      <Action kind="secondary" fill>
        Restore workflow to this connection
      </Action>
      <Action kind="secondary" small>
        Replace
      </Action>
      <Action kind="text" icon={Continue} label="Open" />
    </>,
  );
  const [add, restore, replace, open] = buttons();
  for (const [index, space] of [t.layout.section, t.layout.inset, t.layout.rowX, 0].entries()) {
    expect(buttons()[index].props.style).toMatchObject({ paddingLeft: space, paddingRight: space });
  }
  for (const action of [add, restore]) {
    expect(action.props.style).toMatchObject({ minHeight: t.height.action, height: 'auto', maxWidth: '100%' });
    expect(action.findByProps({ testID: 'button-label' }).props.numberOfLines).toBeUndefined();
  }
  expect(replace.props.style.minHeight).toBe(t.height.touch);
  expect(open.props.style).toMatchObject({ width: t.height.touch, height: t.height.touch });
});

test('toolbar labels and bare glyphs sit inside their own wash and do not move when pressed', () => {
  render(
    <AppBarActionProvider value>
      <Action>Done</Action>
      <Action icon={Continue} label="Continue" />
    </AppBarActionProvider>,
  );
  const [word, icon] = buttons();
  const rest = buttons().map((b) => b.props.style);
  expect(word.props.style).toMatchObject({ paddingLeft: t.layout.rowX, paddingRight: t.layout.rowX });
  expect(icon.props.style).toMatchObject({ paddingLeft: 0, paddingRight: 0 });
  for (const b of [word, icon]) {
    expect(b.props.style.justifyContent).toBe('center');
    act(() => b.props.onPressIn());
    const wash = b.findByProps({ testID: 'button-wash' }).props;
    expect(wash.pointerEvents).toBe('none');
    expect(wash.style.left).toBe(wash.style.right);
    expect(wash.animate.opacity).toBe(t.opacity.pressWash);
    expect(buttons().map((node) => node.props.style)).toEqual(rest);
    act(() => b.props.onPressOut());
    expect(b.findByProps({ testID: 'button-wash' }).props.animate.opacity).toBe(0);
  }
});

test('the empty feedback slot is shared evenly until its spinner takes the space', () => {
  const show = (loading: boolean) =>
    render(
      <Action kind="primary" fill loading={loading} reserve={['Add workflow', 'Adding…']}>
        {loading ? 'Adding…' : 'Add workflow'}
      </Action>,
    );
  show(false);
  const [button] = buttons();
  const slot = () => button.findByProps({ testID: 'button-icon-slot' }).props.animate;
  const shift = () => button.findByProps({ testID: 'button-label' }).parent!.props.style.right;
  const resting = slot();
  expect(button.findAllByType(ButtonText)).toHaveLength(1);
  expect(shift() * 2).toBe(resting.width + resting.marginRight);
  show(true);
  expect(slot()).toEqual(resting);
  expect(shift()).toBe(0);
  expect(button.props.isDisabled).toBe(true);
  expect(button.findAllByType(ButtonText)).toHaveLength(1);
  show(false);
  expect(shift() * 2).toBe(resting.width + resting.marginRight);
});

test('scale the one-line threshold with the font and recheck a stacked row when type shrinks in place', () => {
  mockScale = 1.6;
  render(provider('Test connection'));
  const original = buttons();
  act(() => layout(390));
  act(() => measure('Test connection', mockScale));
  expect(row().props.style.flexDirection).toBe('row');
  act(() => measure('Test connection', 2 * mockScale));
  expect(row().props.style.flexDirection).toBe('column-reverse');

  mockScale = 1;
  render(provider('Test connection'));
  act(() => measure('Test connection', mockScale));
  expect(row().props.style.flexDirection).toBe('row');
  expect(buttons()[0]).toBe(original[0]);
  expect(buttons()[1]).toBe(original[1]);
});

test('a compact feedback label still reserves the wider verb without another accessible target', () => {
  render(
    <Action small icon={Continue} reserve={['Paste', 'Pasted']}>
      Paste
    </Action>,
  );
  const [label, ...copies] = buttons()[0].findAllByType(ButtonText);
  expect(label.props.children).toBe('Paste');
  expect(copies.map((copy) => copy.props.children)).toEqual(['Paste', 'Pasted']);
  for (const copy of copies) {
    expect(copy.props).toMatchObject({ accessible: false, pointerEvents: 'none', style: { height: 0 } });
  }
});

test('unavailable actions use a recessed fill without fading the paper; an in-flight action keeps its progress legible', () => {
  const c = designColors.light;
  for (const [loading, foreground, surface] of [
    [false, c.disabled, c.weak],
    [true, c.onTint, c.tint],
  ] as const) {
    render(
      <Action kind="primary" disabled loading={loading}>
        Connect
      </Action>,
    );
    const [button] = buttons();
    expect(button.props.accessibilityState).toMatchObject({ disabled: true, busy: loading });
    expect(button.props.style.opacity).toBe(1);
    expect(button.findByProps({ testID: 'button-label' }).props.style.color).toBe(foreground);
    expect(button.findByProps({ testID: 'button-surface' }).props.style.backgroundColor).toBe(surface);
  }
});
