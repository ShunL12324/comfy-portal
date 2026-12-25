import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import {
  DeviceEventEmitter,
  Dimensions,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  type HostInstance,
} from 'react-native';
import { AdaptiveTextInput, SheetAwareTextInput } from '@/components/self-ui/adaptive-sheet-components';
import { advance } from '../../../support/disclosure-motion';
import {
  BottomSheetBackdrop,
  BottomSheetFooter,
  BottomSheetScrollView,
  BottomSheetModal,
  KEYBOARD_STATUS,
} from '@gorhom/bottom-sheet';
import { Sheet, SheetActions, useSheetBackHandler } from '@/components/ui/design-system/overlays';
import { enterSheetStack, leaveSheetStack, sheetStackDepth } from '@/components/ui/design-system/sheet-stack';
import { designColors, designTokens as t } from '@/constants/design-tokens';

const mockHandle = { present: jest.fn(), close: jest.fn() };
const mockScroll = { measureInWindow: jest.fn(), scrollTo: jest.fn() };
jest.mock('@/components/self-ui/bottom-sheet-keyboard-aware-scroll-view', () => ({}));
jest.mock('react-native-keyboard-controller', () => ({}));
jest.mock('nativewind', () => ({ cssInterop: jest.fn() }));
let mockReduced = false;
let mockSheetMode: keyof typeof designColors = 'dark';
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => mockSheetMode }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
let mockKeyboard = KEYBOARD_STATUS.HIDDEN;
jest.mock('@gorhom/bottom-sheet', () => ({
  KEYBOARD_STATUS: { HIDDEN: 1, SHOWN: 2 },
  BottomSheetFooter: ({ children }: any) => children,
  BottomSheetHandle: 'Handle',
  BottomSheetBackdrop: 'Backdrop',
  BottomSheetModal: ({
    ref,
    containerComponent: Layer,
    backdropComponent: Backdrop,
    animatedIndex,
    animatedPosition,
    footerComponent: Footer,
    backgroundComponent: Background,
    handleComponent: Handle,
    children,
  }: any) => {
    jest.requireActual('react').useImperativeHandle(ref, () => mockHandle, []);
    return (
      <Layer>
        <Backdrop animatedIndex={animatedIndex} animatedPosition={animatedPosition} />
        <Background />
        <Handle />
        {children}
        {Footer && <Footer animatedFooterPosition={{ get: () => 160 }} />}
      </Layer>
    );
  },
  BottomSheetTextInput: 'SheetTextInput',
  BottomSheetScrollView: ({ children, ref }: any) => {
    jest.requireActual('react').useImperativeHandle(ref, () => mockScroll, []);
    return children;
  },
  useBottomSheetInternal: () => ({
    animatedDetentsState: { get: () => ({ detents: [220] }) },
    animatedPosition: { get: () => 220 },
    animatedKeyboardState: { get: () => ({ status: mockKeyboard }) },
  }),
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 50, bottom: 34 }) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  ...jest.requireActual('../../../support/disclosure-motion'),
  useAnimatedStyle: (read: () => object) => ({ ...read(), read }),
  useDerivedValue: (read: () => unknown) => ({ get: read }),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: () => null }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  ActionRow: ({ children }: any) => children,
  SheetSurfaceProvider: ({ children }: any) => children,
  Title: () => null,
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors[mockSheetMode],
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ MetaLine: () => null }));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: () => null }));

test('Escape on Web only dismisses the foremost sheet and respects the current close guard', () => {
  const platform = Platform.OS;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const listeners = new Set<(key: KeyboardEvent) => void>();
  const outer = jest.fn();
  const inner = jest.fn();
  const key = (parts = {}) => {
    const e = { key: 'Escape', preventDefault: jest.fn(), ...parts };
    listeners.forEach((listener) => listener(e as unknown as KeyboardEvent));
    return e;
  };
  function Pair({ locked = false }) {
    useSheetBackHandler('parent', true, outer);
    useSheetBackHandler('picker', !locked, inner);
    return null;
  }
  let tree: ReactTestRenderer | undefined;
  try {
    Platform.OS = 'web';
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        addEventListener: (_: string, fn: (e: KeyboardEvent) => void) => listeners.add(fn),
        removeEventListener: (_: string, fn: (e: KeyboardEvent) => void) => listeners.delete(fn),
      },
    });
    enterSheetStack('parent');
    enterSheetStack('picker');
    act(() => {
      tree = create(<Pair locked />);
    });
    key();
    expect(outer).not.toHaveBeenCalled();
    expect(inner).not.toHaveBeenCalled();
    act(() => tree?.update(<Pair />));
    key({ key: 'Enter' });
    key({ isComposing: true });
    key({ repeat: true });
    key({ defaultPrevented: true });
    expect(inner).not.toHaveBeenCalled();
    expect(key().preventDefault).toHaveBeenCalled();
    expect(inner).toHaveBeenCalledTimes(1);
    expect(outer).not.toHaveBeenCalled();
    leaveSheetStack('picker');
    key();
    expect(outer).toHaveBeenCalledTimes(1);
  } finally {
    act(() => tree?.unmount());
    leaveSheetStack('picker');
    leaveSheetStack('parent');
    Platform.OS = platform;
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  expect(listeners.size).toBe(0);
});

test('a push moves opaque paper offscreen and back while a single scrim stays behind both sheets', () => {
  const close = jest.fn();
  const height = Dimensions.get('window').height;
  const render = (queue: boolean) => (
    <>
      <Sheet open onClose={close} title="Connections">
        <TextInput defaultValue="Studio" />
      </Sheet>
      <Sheet open={queue} onClose={jest.fn()} stackBehavior="push" title="Queue">
        <Text>Waiting</Text>
      </Sheet>
    </>
  );
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(render(false));
  });
  try {
    const input = tree.root.findByType(TextInput);
    const parent = tree.root.findByType(BottomSheetModal);
    const views = () => parent.findAllByType(View);
    const frame = () => views().find((v) => v.props.accessibilityElementsHidden !== undefined)!;
    const current = (y: number, covered: boolean, dim: number = 1) => {
      const paper = frame();
      const style = StyleSheet.flatten(paper.props.style).read();
      expect(style.opacity ?? 1).toBe(1);
      expect(style.transform[0].translateY).toBeCloseTo(y);
      expect(paper.props.accessibilityElementsHidden).toBe(covered);
      expect(paper.props.pointerEvents).toBe(covered ? 'none' : 'box-none');
      const scrims = tree.root
        .findAllByType(View)
        .map((v) => StyleSheet.flatten(v.props.style))
        .filter((s) => s?.backgroundColor === designColors.dark.shade && !s.read().transform);
      expect(scrims).toHaveLength(1);
      expect(scrims[0].read().opacity).toBeCloseTo(dim);
      const tint = views()
        .map((v) => StyleSheet.flatten(v.props.style))
        .find((s) => s?.backgroundColor === designColors.dark.shade && s.borderTopLeftRadius === t.radius.sheet);
      expect(tint.read().transform[0].translateY).toBe(height - 376);
      expect(tint.read().opacity).toBeCloseTo(y / 376);
      for (const backdrop of tree.root.findAllByType(BottomSheetBackdrop)) {
        expect(StyleSheet.flatten(backdrop.props.style).backgroundColor).toBe('transparent');
      }
      expect(tree.root.findByType(TextInput)).toBe(input);
    };
    parent.props.animatedPosition.set(height - 376);
    parent.props.animatedIndex.set(0);
    advance(1);
    current(0, false);
    act(() => tree.update(render(true)));
    advance(0.25);
    current(94, true);
    advance(0.5);
    current(188, true);
    advance(1);
    current(376, true);
    act(() => tree.update(render(false)));
    advance(0.5);
    current(188, false);
    advance(0.75);
    current(94, false);
    // Reopen before the exit ends, then enable Reduce Motion in flight.
    act(() => tree.update(render(true)));
    advance(0.5);
    current(235, true);
    mockReduced = true;
    act(() => tree.update(render(true)));
    current(376, true);
    act(() => tree.update(render(false)));
    current(0, false);
    expect(close).not.toHaveBeenCalled();
    act(() => parent.props.onAnimate(0, -1));
    parent.props.animatedIndex.set(-0.5);
    current(0, false, 1 / 2);
  } finally {
    mockReduced = false;
    act(() => tree.unmount());
    advance(1);
  }
});

describe('Sheet footer', () => {
  let tree: ReactTestRenderer;
  afterEach(() => act(() => tree.unmount()));

  it.each([
    [KEYBOARD_STATUS.HIDDEN, 34],
    [KEYBOARD_STATUS.SHOWN, 0],
  ])('paints the safe inset inside the measured footer (keyboard %i)', (status, inset) => {
    mockKeyboard = status;
    act(() => {
      tree = create(
        <Sheet open onClose={jest.fn()} title="History" footer={<Text>Add</Text>}>
          <Text>Last row</Text>
        </Sheet>,
      );
    });
    const footer = tree.root.findByType(BottomSheetFooter);
    expect(footer.props.bottomInset ?? 0).toBe(0);
    const style = StyleSheet.flatten(footer.props.children.props.style);
    expect(style).toMatchObject({
      backgroundColor: designColors.dark.card,
      paddingBottom: Math.max(t.layout.related, inset),
    });
    const scroll = tree.root.findByType(BottomSheetScrollView);
    expect(scroll.props.enableFooterMarginAdjustment).toBe(true);
    expect(scroll.props.contentContainerStyle.paddingBottom).toBe(t.layout.inset);
  });

  it('keeps the safe inset after the last inline action in a sheet without a footer', () => {
    act(() => {
      tree = create(
        <Sheet open onClose={jest.fn()} title="Connection">
          <Text>Remove connection</Text>
        </Sheet>,
      );
    });
    const scroll = tree.root.findByType(BottomSheetScrollView);
    expect(scroll.props.enableFooterMarginAdjustment).toBe(false);
    expect(scroll.props.contentContainerStyle.paddingBottom).toBe(Math.max(t.layout.inset, 34));
    expect(tree.root.findAllByType(BottomSheetFooter)).toHaveLength(0);
  });
});

test('layout settling during an ordinary dismissal cannot enqueue a second close', () => {
  const show = (open: boolean) => (
    <Sheet open={open} onClose={jest.fn()} title="Add workflow">
      <TextInput />
    </Sheet>
  );
  let tree!: ReactTestRenderer;
  mockHandle.close.mockClear();
  act(() => {
    tree = create(show(true));
  });
  const first = tree.root.findByType(BottomSheetModal).props;
  act(() => {
    first.onAnimate(-1, 0);
    first.onChange(0);
  });
  act(() => tree.update(show(false)));
  act(() => {
    first.onAnimate(0, -1);
    first.onAnimate(-1, 0);
    first.onChange(0);
  });
  expect(mockHandle.close).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});

test('an early portal callback sees the final action of its opening, exactly once', () => {
  const enter = jest.fn();
  const close = jest.fn();
  const render = (open: boolean) => (
    <Sheet
      open={open}
      onClose={close}
      onDismiss={() => {
        if (!open) enter();
      }}
      title="Details"
    >
      <TextInput />
    </Sheet>
  );
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(render(true));
  });
  const beforeDismiss = tree.root.findByType(BottomSheetModal).props.onDismiss;
  act(() => tree.update(render(false)));
  act(() => {
    beforeDismiss();
    beforeDismiss();
  });
  expect(enter).toHaveBeenCalledTimes(1);
  expect(close).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test('a shared image handoff leaves in place, while the next regular exit uses its own motion', () => {
  const show = (open: boolean, instantExit = false) => (
    <Sheet open={open} instantExit={instantExit} onClose={jest.fn()} title="Parameters">
      <TextInput />
    </Sheet>
  );
  let tree!: ReactTestRenderer;
  mockHandle.close.mockClear();
  act(() => {
    tree = create(show(true));
  });
  act(() => tree.update(show(false, true)));
  expect(mockHandle.close).toHaveBeenLastCalledWith({ duration: 0 });
  act(() => tree.update(show(true)));
  act(() => tree.update(show(false)));
  expect(mockHandle.close).toHaveBeenLastCalledWith();
  expect(mockHandle.close).toHaveBeenCalledTimes(2);
  act(() => tree.unmount());
});

test('an entrance arriving after close cannot cover a replacement, even if the portal kept the initial handlers', () => {
  const show = (open: boolean) => (
    <Sheet open={open} onClose={jest.fn()} title="Converting">
      <TextInput />
    </Sheet>
  );
  let tree!: ReactTestRenderer;
  const before = sheetStackDepth();
  mockHandle.close.mockClear();
  act(() => {
    tree = create(show(true));
  });
  const first = tree.root.findByType(BottomSheetModal).props;
  expect(sheetStackDepth()).toBe(before + 1);
  act(() => tree.update(show(false)));
  act(() => {
    enterSheetStack('cannot-read');
    first.onAnimate(-1, 0);
    first.onChange(0);
  });
  expect(sheetStackDepth()).toBe(before + 1);
  expect(mockHandle.close).toHaveBeenCalledTimes(2);
  act(() => tree.update(show(true)));
  act(() => {
    first.onChange(0);
    first.onDismiss();
  });
  expect(mockHandle.close).toHaveBeenCalledTimes(2);
  expect(sheetStackDepth()).toBe(before + 2);
  act(() => {
    tree.unmount();
    leaveSheetStack('cannot-read');
  });
  expect(sheetStackDepth()).toBe(before);
});

test('a closing Sheet can reopen in place, keeping the editor alive and ignoring delayed callbacks', () => {
  const onClose = jest.fn();
  const onDismiss = jest.fn();
  const change = jest.fn();
  const render = (open: boolean) => (
    <Sheet open={open} onClose={onClose} onDismiss={onDismiss} title="Server">
      <TextInput onChangeText={change} />
    </Sheet>
  );
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(render(true));
  });
  const modal = () => tree.root.findByType(BottomSheetModal);
  const input = () => tree.root.findByType(TextInput);
  const original = input();
  expect(modal().props.overrideReduceMotion).toBe('never');
  act(() => tree.update(render(false)));
  const finishOld = modal().props.onDismiss;
  mockReduced = true;
  act(() => tree.update(render(true)));
  expect(modal().props.overrideReduceMotion).toBe('always');
  act(() => finishOld());
  expect(input()).toBe(original);
  act(() => input().props.onChangeText('new draft'));
  expect(change).toHaveBeenCalledWith('new draft');
  expect(onClose).not.toHaveBeenCalled();
  expect(onDismiss).not.toHaveBeenCalled();
  const finishNew = modal().props.onDismiss;
  act(() => {
    modal().props.onAnimate(0, -1);
    finishNew();
    finishNew();
    tree.update(render(false));
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onDismiss).toHaveBeenCalledTimes(1);
  expect(tree.toJSON()).toBeNull();
  mockReduced = false;
  act(() => tree.unmount());
});

describe('sheet input visibility', () => {
  let tree: ReactTestRenderer;
  let active: HostInstance;
  const onFocus = jest.fn();
  const show = (y = 500) => DeviceEventEmitter.emit('keyboardDidShow', { endCoordinates: { screenY: y, height: 300 } });
  const field = (top: number) =>
    ({
      measureInWindow: (read: (x: number, y: number, width: number, height: number) => void) => read(32, top, 300, 44),
    }) as HostInstance;
  const render = (open = true, footer = false) => (
    <Sheet title="Connection" open={open} onClose={jest.fn()} footer={footer ? <Text>Save</Text> : null}>
      <AdaptiveTextInput testID="address" onFocus={onFocus} />
      <SheetAwareTextInput testID="name" />
    </Sheet>
  );
  const focus = (n: number, view: HostInstance) => {
    active = view;
    tree.root.findAllByType('SheetTextInput' as never)[n].props.onFocus?.({ currentTarget: active });
  };
  const frame = () =>
    act(() => {
      jest.advanceTimersByTime(32);
    });
  beforeEach(() => {
    mockReduced = false;
    mockSheetMode = 'dark';
    active = field(184);
    jest.useFakeTimers();
    jest.clearAllMocks();
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockImplementation(() => active);
    jest.spyOn(Keyboard, 'metrics').mockReturnValue(undefined);
    mockScroll.measureInWindow.mockImplementation((read) => read(0, 80, 390, 700));
    act(() => {
      tree = create(render());
    });
  });
  afterEach(() => {
    act(() => {
      tree.unmount();
    });
    jest.restoreAllMocks();
    jest.useRealTimers();
  });
  it('retains a focused field while the sheet, handle and footer switch themes', () => {
    act(() => tree.update(render(true, true)));
    const input = tree.root.findAllByType('SheetTextInput' as never)[0];
    focus(0, field(270));
    show();
    frame();
    for (const mode of ['light', 'dark'] as const) {
      mockSheetMode = mode;
      act(() => tree.update(render(true, true)));
      const c = designColors[mode];
      const background = tree.root.findByType(tree.root.findByType(BottomSheetModal).props.backgroundComponent);
      const handle = tree.root.findByType('Handle' as never);
      expect(StyleSheet.flatten(background.findByType(View).props.style).backgroundColor).toBe(c.card);
      expect(handle.props.style.backgroundColor).toBe('transparent');
      expect(handle.props.indicatorStyle.backgroundColor).toBe(c.line);
      expect(
        StyleSheet.flatten(tree.root.findByType(BottomSheetFooter).props.children.props.style).backgroundColor,
      ).toBe(c.card);
      expect(tree.root.findAllByType('SheetTextInput' as never)[0]).toBe(input);
      expect(input.props.cursorColor).toBe(c.tint);
      expect(mockScroll.scrollTo).not.toHaveBeenCalled();
    }
  });
  it('reveals both adaptive and Gluestack inputs when the keyboard stays up', () => {
    focus(0, field(184));
    show();
    frame();
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(mockScroll.scrollTo).not.toHaveBeenCalled();
    focus(1, field(520));
    frame();
    expect(mockScroll.scrollTo).toHaveBeenCalledWith({ y: 80, animated: true });
    tree.root.findByType(BottomSheetScrollView).props.onScroll({ nativeEvent: { contentOffset: { y: 80 } } });
    focus(0, field(60));
    frame();
    expect(mockScroll.scrollTo).toHaveBeenLastCalledWith({ y: 44, animated: true });
  });
  it('drops a late window read after the keyboard leaves', () => {
    let finish!: () => void;
    mockScroll.measureInWindow.mockImplementationOnce((read) => {
      finish = () => read(0, 80, 390, 700);
    });
    focus(0, field(520));
    show();
    frame();
    DeviceEventEmitter.emit('keyboardDidHide', {});
    finish();
    expect(mockScroll.scrollTo).not.toHaveBeenCalled();
  });
  it('keeps the newest geometry when the keyboard moves twice', () => {
    let finish!: () => void;
    mockScroll.measureInWindow.mockImplementationOnce((read) => {
      finish = () => read(0, 80, 390, 700);
    });
    focus(0, field(520));
    show();
    frame();
    show(450);
    frame();
    finish();
    expect(mockScroll.scrollTo.mock.calls).toEqual([[{ y: 130, animated: true }]]);
  });
  it('leaves fields on a different surface alone', () => {
    active = field(520);
    show();
    frame();
    expect(mockScroll.scrollTo).not.toHaveBeenCalled();
  });
  it('forgets a keyboard hidden between closing and reversing the dismissal', () => {
    focus(0, field(130));
    show();
    frame();
    act(() => tree.update(render(false)));
    DeviceEventEmitter.emit('keyboardDidHide', {});
    act(() => tree.update(render(true)));
    focus(0, field(540));
    frame();
    expect(mockScroll.scrollTo).not.toHaveBeenCalled();
  });
  it('does not move a closing sheet or continue measuring after a manual scroll', () => {
    let finish!: () => void;
    mockScroll.measureInWindow.mockImplementationOnce((read) => {
      finish = () => read(0, 80, 390, 700);
    });
    focus(0, field(520));
    show();
    frame();
    tree.root.findByType(BottomSheetScrollView).props.onScroll({ nativeEvent: { contentOffset: { y: 28 } } });
    finish();
    show();
    act(() => tree.update(render(false)));
    frame();
    expect(mockScroll.scrollTo).not.toHaveBeenCalled();
  });
  it('ignores a parent scroll when the field is covered by another sheet', () => {
    focus(1, field(540));
    show();
    try {
      act(() => enterSheetStack('foreground-confirm'));
      frame();
      expect(mockScroll.scrollTo).not.toHaveBeenCalled();
    } finally {
      act(() => leaveSheetStack('foreground-confirm'));
    }
    focus(1, field(500));
    frame();
    expect(mockScroll.scrollTo).toHaveBeenCalledWith({ y: 60, animated: true });
  });
  it('drops a stale read if the old field finishes measuring after a different one has focus', () => {
    let finish!: () => void;
    const previous = {
      measureInWindow: (read: Parameters<HostInstance['measureInWindow']>[0]) => {
        finish = () => read(32, 530, 300, 44);
      },
    } as HostInstance;
    focus(0, previous);
    show();
    frame();
    focus(1, field(464));
    frame();
    finish();
    expect(mockScroll.scrollTo.mock.calls).toEqual([[{ y: 24, animated: true }]]);
  });
  it('reads the visible keyboard when a fresh form already has focus', () => {
    jest.mocked(Keyboard.metrics).mockReturnValue({ screenY: 500, screenX: 0, width: 390, height: 300 });
    focus(0, field(518));
    frame();
    expect(mockScroll.scrollTo).toHaveBeenCalledWith({ y: 78, animated: true });
  });
  it('rechecks the fixed actions when rotation shortens the scroll viewport', () => {
    act(() => tree.update(render(true, true)));
    tree.root.findByType(BottomSheetFooter).props.children.props.onLayout({ nativeEvent: { layout: { height: 60 } } });
    focus(1, field(376));
    show();
    frame();
    expect(mockScroll.scrollTo).not.toHaveBeenCalled();
    mockScroll.measureInWindow.mockImplementationOnce((read) => read(0, 80, 390, 348));
    act(() => tree.root.findByType(BottomSheetScrollView).props.onLayout({ nativeEvent: { layout: { height: 348 } } }));
    frame();
    expect(mockScroll.scrollTo.mock.calls).toEqual([[{ y: 68, animated: true }]]);
  });
  it('reserves the fixed actions once and respects reduced motion', () => {
    mockReduced = true;
    act(() => tree.update(render(true, true)));
    tree.root
      .findByType(BottomSheetFooter)
      .props.children.props.onLayout?.({ nativeEvent: { layout: { height: 60 } } });
    focus(1, field(424));
    show();
    frame();
    expect(mockScroll.scrollTo.mock.calls).toEqual([[{ y: 44, animated: false }]]);
  });
});

test('a confirmation keeps the destructive choice above a quiet separate cancel target', () => {
  const cancel = jest.fn();
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <SheetActions confirmation onCancel={cancel}>
        <View testID="choice" />
      </SheetActions>,
    );
  });
  const [commit, escape] = tree.root.findAll((n) => n.props.testID === 'choice' || n.props.testID === 'sheet-cancel', {
    deep: false,
  });
  expect(commit.props.testID).toBe('choice');
  expect(escape.props).toMatchObject({ fill: true, kind: 'text', onPress: cancel });
  act(() => tree.unmount());
});
