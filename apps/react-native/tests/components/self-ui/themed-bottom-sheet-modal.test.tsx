/**
 * A closed ThemedBottomSheetModal mounts nothing: a Run page has a picker on every row. `present()` mounts
 * Gorhom's modal and presents it; once dismissed it unmounts again.
 */
import { createRef } from 'react';
import { TextInput } from 'react-native';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { ReduceMotion } from 'react-native-reanimated';
import { act, create } from 'react-test-renderer';
import { ThemedBottomSheetModal } from '@/components/self-ui/themed-bottom-sheet-modal';

const mockPresent = jest.fn();
let mockReduced = false;
let mockTop = 0;
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: mockTop, bottom: 34, left: 0, right: 0 }),
}));
const mockClose = jest.fn();
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('react-native-reanimated', () => ({ ReduceMotion: { Always: 'always', Never: 'never', System: 'system' } }));
let mockOnDismiss: (() => void) | undefined;

jest.mock('@gorhom/bottom-sheet', () => {
  const { forwardRef: mockForwardRef, useImperativeHandle: mockUseImperativeHandle } = jest.requireActual('react');
  return {
    BottomSheetModal: mockForwardRef(function MockModal(
      props: { onDismiss?: () => void; children?: React.ReactNode },
      ref: unknown,
    ) {
      mockOnDismiss = props.onDismiss;
      mockUseImperativeHandle(ref, () => ({
        present: mockPresent,
        close: mockClose,
        dismiss: () => props.onDismiss?.(),
      }));
      return props.children;
    }),
  };
});
jest.mock('@/components/ui/design-system/overlays', () => ({
  SheetBackground: () => null,
  SheetHandle: () => null,
  useDiscardGuard: () => ({ request: () => {}, asking: false, confirm: null }),
  useSheetBackdrop: () => undefined,
  useSheetBackHandler: () => {},
  useSheetFrame: () => ({}),
  useSheetLayer: () => ({ enter: () => {}, leave: () => {}, onAnimate: () => {}, containerComponent: undefined }),
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  SheetSurfaceProvider: ({ children }: any) => children,
}));
jest.mock('@/components/ui/design-system/control-density', () => ({
  ControlDensityProvider: ({ children }: any) => children,
}));

test('mounts its modal only from present() until it is dismissed', () => {
  const ref = createRef<any>();
  const onDismiss = jest.fn();
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(
      <ThemedBottomSheetModal ref={ref} onDismiss={onDismiss} snapPoints={['50%']}>
        content
      </ThemedBottomSheetModal>,
    );
  });
  expect(tree.toJSON()).toBeNull();
  // Dismissing a sheet that never opened is a no-op.
  act(() => ref.current.dismiss());
  expect(onDismiss).not.toHaveBeenCalled();

  act(() => ref.current.present());
  expect(tree.toJSON()).toBe('content');
  expect(mockPresent).toHaveBeenCalledTimes(1);

  act(() => mockOnDismiss?.());
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(tree.toJSON()).toBeNull();

  // It opens again the same way.
  act(() => ref.current.present());
  expect(tree.toJSON()).toBe('content');
  expect(mockPresent).toHaveBeenCalledTimes(2);
  act(() => tree.unmount());
});

test('a new present supersedes the previous exit without unmounting the field', () => {
  const ref = createRef<BottomSheetModal<string>>();
  const onDismiss = jest.fn();
  const change = jest.fn();
  let tree!: ReturnType<typeof create>;
  const render = (override?: ReduceMotion) => (
    <ThemedBottomSheetModal ref={ref} onDismiss={onDismiss} overrideReduceMotion={override} snapPoints={['85%']}>
      <TextInput onChangeText={change} />
    </ThemedBottomSheetModal>
  );
  act(() => {
    tree = create(render());
  });
  act(() => ref.current?.present('first'));
  const modal = () => tree.root.findByType(BottomSheetModal);
  const original = tree.root.findByType(TextInput);
  expect(modal().props.overrideReduceMotion).toBe('never');
  act(() => ref.current?.close());
  expect(mockClose).toHaveBeenCalledTimes(1);
  const stale = mockOnDismiss;
  act(() => ref.current?.present('next'));
  expect(mockPresent).toHaveBeenLastCalledWith('next');
  act(() => stale?.());
  expect(onDismiss).not.toHaveBeenCalled();
  mockReduced = true;
  act(() => tree.update(render()));
  expect(modal().props.overrideReduceMotion).toBe('always');
  act(() => tree.update(render(ReduceMotion.System)));
  expect(modal().props.overrideReduceMotion).toBe('system');
  expect(tree.root.findByType(TextInput)).toBe(original);
  act(() => original.props.onChangeText('fresh'));
  expect(change).toHaveBeenCalledWith('fresh');
  const finish = mockOnDismiss;
  act(() => {
    modal().props.onAnimate(0, -1, 100, 900);
    finish?.();
    finish?.();
  });
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(tree.toJSON()).toBeNull();
  mockReduced = false;
  act(() => tree.unmount());
});

test('keeps a keyboard-lifted picker below the safe area without stacking caller insets', () => {
  const ref = createRef<BottomSheetModal>();
  const points = ['85%'];
  const render = (override?: number) => (
    <ThemedBottomSheetModal
      ref={ref}
      topInset={override}
      snapPoints={points}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      enableDynamicSizing={false}
    >
      <TextInput value="eul" />
    </ThemedBottomSheetModal>
  );
  let tree!: ReturnType<typeof create>;
  act(() => {
    tree = create(render());
  });
  mockPresent.mockClear();
  act(() => ref.current?.present());
  const original = tree.root.findByType(TextInput);
  for (const [safeTop, override, expected] of [
    [62, undefined, 62],
    [0, undefined, 0],
    [59, undefined, 59],
    [59, 59, 59],
    [59, 0, 0],
    [59, 24, 24],
  ] as const) {
    mockTop = safeTop;
    act(() => tree.update(render(override)));
    const modal = tree.root.findByType(BottomSheetModal);
    expect(modal.props.topInset).toBe(expected);
    expect(modal.props.snapPoints).toBe(points);
    expect(modal.props.keyboardBehavior).toBe('interactive');
    expect(modal.props.keyboardBlurBehavior).toBe('restore');
    expect(tree.root.findByType(TextInput)).toBe(original);
  }
  expect(mockPresent).toHaveBeenCalledTimes(1);
  mockTop = 0;
  act(() => tree.unmount());
});
