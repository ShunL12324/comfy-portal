import 'react-native-gesture-handler/jestSetup';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GestureDetector, FlatList } from 'react-native-gesture-handler';
import { withTiming, type SharedValue } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { BackHandler, Modal, Platform } from 'react-native';
import { ResumableZoom } from 'react-native-zoom-toolkit';
import { designTokens as t } from '@/constants/design-tokens';
import { MediaViewer, type MediaViewerItem } from '@/features/gallery/components/media-viewer';
import { CloseButton } from '@/components/ui/design-system/close-button';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { ViewerOverflowMenu } from '@/features/gallery/components/media-viewer/viewer-overflow-menu';

let mockReduced = false;
let mockNeighbours = false;
let mockSaved = false;
// Native image display, UI animation writes and the callback to React can be
// observed on separate frames. Most tests drain these synchronously.
let mockUI: (() => void)[] | undefined;
let mockRN: (() => void)[] | undefined;
let mockReaction: (() => void) | undefined;
const mockScroll = jest.fn();
const mockVideoPlay = jest.fn();
const mockVideoPause = jest.fn();
const mockCreatePlayer = jest.fn((uri: string) => ({
  uri,
  play: mockVideoPlay,
  pause: mockVideoPause,
  currentTime: 0,
  duration: 6,
  addListener: () => ({ remove: jest.fn() }),
}));
const mockZoom = jest.fn();
const mockReset = jest.fn();
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/glass', () => ({
  floatingSurfaces: true,
  GlassScope: ({ children }: any) => children,
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.dark,
  Action: () => null,
  Copy: () => null,
}));
jest.mock('@/components/ui/design-system/edge-fade', () => ({ EdgeFade: () => null }));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: () => null }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/features/gallery/components/media-viewer/viewer-details', () => ({ ViewerDetailsSheet: () => null }));
jest.mock('@/features/gallery/components/media-viewer/use-media-viewer-actions', () => ({
  useMediaViewerActions: () => ({
    canShare: true,
    canSetThumbnail: true,
    busy: null,
    source: mockSaved ? { asset: { id: 'saved-second' } } : undefined,
  }),
}));
jest.mock('@/features/gallery/components/media-viewer/viewer-overflow-menu', () => ({
  ViewerOverflowMenu: () => null,
}));
jest.mock('@/features/gallery/components/media-viewer/transition-geometry', () => ({
  ...jest.requireActual('@/features/gallery/components/media-viewer/transition-geometry'),
  // The Jest host View provides a no-op measureInWindow.
  measureInWindow: async () => ({ x: 0, y: 0, width: 390, height: 844 }),
}));
jest.mock('@/features/gallery/components/media-viewer/viewer-tool', () => ({ ViewerToolLayer: () => null }));
jest.mock('@/constants/icons', () => ({ Continue: () => null, Info: () => null }));
jest.mock('@/utils/toast', () => ({ AppToast: () => null, showToast: { error: jest.fn() } }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: ({ children }: any) => children }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 48, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('react-native-gesture-handler', () => {
  const React = jest.requireActual('react');
  return {
    Gesture: jest.requireActual('react-native-gesture-handler').Gesture,
    GestureHandlerRootView: ({ children }: any) => children,
    GestureDetector: ({ children }: any) => children,
    FlatList: ({ ref, renderItem, data, initialScrollIndex }: any) => {
      React.useImperativeHandle(ref, () => ({ scrollToOffset: mockScroll }));
      if (mockNeighbours)
        return data.map((item: MediaViewerItem, index: number) =>
          React.createElement(React.Fragment, { key: item.assetId ?? item.uri }, renderItem({ item, index })),
        );
      return data[initialScrollIndex]
        ? renderItem({ item: data[initialScrollIndex], index: initialScrollIndex })
        : null;
    },
  };
});
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('expo-video', () => ({
  useVideoPlayer: (uri: string) => jest.requireActual('react').useMemo(() => mockCreatePlayer(uri), [uri]),
  VideoView: () => null,
}));
jest.mock('react-native-zoom-toolkit', () => {
  const React = jest.requireActual('react');
  return {
    fitContainer: (_aspect: number, bounds: unknown) => bounds,
    ResumableZoom: ({ ref, onUpdate, children }: any) => {
      const scale = React.useRef(1);
      React.useImperativeHandle(ref, () => ({
        getState: () => ({ scale: scale.current }),
        setTransformState: (next: any, animated: boolean) => {
          mockZoom(next, animated);
          scale.current = next.scale;
          onUpdate(next);
        },
        reset: (animated: boolean) => {
          mockReset(animated);
          scale.current = 1;
          onUpdate({ scale: 1 });
        },
      }));
      return children;
    },
  };
});
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (mockRN) mockRN.push(() => fn(...args));
    else fn(...args);
  },
}));
jest.mock('react-native-reanimated', () => {
  const { useState, useRef } = jest.requireActual('react');
  return {
    __esModule: true,
    default: { View: jest.requireActual('react-native').View, createAnimatedComponent: (node: unknown) => node },
    Easing: { bezier: jest.fn() },
    ReduceMotion: { Never: 'never' },
    Extrapolation: { CLAMP: 'clamp' },
    useSharedValue: (initial: unknown) =>
      useState(() => {
        const value = {
          value: initial,
          get: () => value.value,
          set: (next: unknown) => {
            const commit = () => {
              value.value = next;
              mockReaction?.();
            };
            if (mockUI) mockUI.push(commit);
            else commit();
          },
        };
        return value;
      })[0],
    useDerivedValue: (read: () => number) => ({ get: read }),
    useAnimatedReaction: (read: () => boolean, react: (next: boolean, previous: boolean | null) => void) => {
      const previous = useRef(null);
      mockReaction = () => {
        const next = read();
        react(next, previous.current);
        previous.current = next;
      };
    },
    interpolate: (x: number, [a, b]: number[], [from, to]: number[]) =>
      from + (to - from) * Math.min(1, Math.max(0, (x - a) / (b - a))),
    useAnimatedStyle: (read: () => object) => ({ read }),
    withTiming: jest.fn((target: number, _opts: unknown, done?: (finished: boolean) => void) => {
      done?.(true);
      return target;
    }),
  };
});

let tree: ReactTestRenderer | undefined;
const onImagePresented = jest.fn();
const onClose = jest.fn();
const onDelete = jest.fn();
const onIndexChange = jest.fn();
const items: MediaViewerItem[] = ['a.jpg', 'b.jpg', 'c.jpg'].map((uri) => ({ uri, kind: 'image' }));
const tile = (item: MediaViewerItem) => ({ x: item.uri === 'b.jpg' ? 120 : 240, y: 220, width: 100, height: 100 });
const measure = jest.fn(async (item: MediaViewerItem) => tile(item));
const root = () => tree!.root;
const pan = () => root().findAllByType(GestureDetector)[0].props.gesture;
const taps = () => root().findAllByType(GestureDetector)[1].props.gesture.toGestureArray();
const list = () => root().findByType(FlatList).props;
const style = (testID = 'viewer-media') => root().findByProps({ testID }).props.style[1].read();
const close = () => root().findByType(CloseButton).props.onPress();
function render(
  data = items,
  hasOrigin = true,
  fitted = false,
  resultPresence?: SharedValue<number>,
  presented = true,
) {
  act(() => {
    const node = (
      <MediaViewer
        resultPresence={resultPresence}
        reuseOrigin={mockSaved ? { width: 196.672, height: 54, right: 21, bottom: 34 } : undefined}
        presented={presented}
        visible
        initialIndex={1}
        items={data}
        onClose={onClose}
        onIndexChange={onIndexChange}
        onDelete={onDelete}
        getOriginRect={hasOrigin ? measure : undefined}
        originFit={fitted ? 'contain' : 'cover'}
        onImagePresented={fitted && hasOrigin ? onImagePresented : undefined}
      />
    );
    if (tree) tree.update(node);
    else tree = create(node);
  });
}
const layout = (width = 390, height = 844) =>
  act(async () => {
    root()
      .findByProps({ testID: 'viewer-stage' })
      .props.onLayout({ nativeEvent: { layout: { width, height } } });
  });
const display = () =>
  act(async () => {
    for (const image of root().findAllByType(Image)) {
      image.props.onLoad({ source: { width: 800, height: 600 } });
      image.props.onDisplay();
    }
  });
const page = (index: number, width = 390) =>
  act(() => {
    list().onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: index * width }, layoutMeasurement: { width } } });
  });
const dragTo = (index: number, event = 'onScroll', width = 390) =>
  act(() => list()[event]?.({ nativeEvent: { contentOffset: { x: index * width }, layoutMeasurement: { width } } }));
const front = () => root().findByProps({ accessibilityLabel: 'Media position' }).props.accessibilityValue.now;
const end = async (success: boolean, translationY = -240) =>
  act(async () => {
    const gesture = pan();
    if (gesture.config.enabled) gesture.handlers.onEnd({ translationY, velocityY: -1080 }, success);
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockReduced = false;
  mockNeighbours = false;
  mockSaved = false;
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  mockUI = undefined;
  mockRN = undefined;
  mockReaction = undefined;
});

it('binds the upward activation edge and returns a cancelled flick to rest without closing', async () => {
  render();
  await layout();
  await display();
  expect(pan().config).toMatchObject({
    enabled: true,
    maxPointers: 1,
    activeOffsetYStart: -t.print.rowTiny,
    failOffsetXStart: -t.layout.field,
    failOffsetXEnd: t.layout.field,
  });
  expect(pan().config.activeOffsetYEnd).toBeUndefined();
  act(() => pan().handlers.onUpdate({ translationY: -240 }));
  expect(style().opacity).toBe(0);
  expect(style('viewer-flight')).toMatchObject({ opacity: 1 });
  expect(style('viewer-flight').width).toBeCloseTo(100 + 290 * Math.exp(-240 / 170));
  await end(false);
  expect(style().transform[0].translateY).toBe(0);
  expect(onClose).not.toHaveBeenCalled();
  await end(true, 50);
  expect(onClose).not.toHaveBeenCalled();
});

it('leaves horizontal paging enabled, then closes by swiping up into the current third tile', async () => {
  render();
  await layout();
  await display();
  expect(list().scrollEnabled).toBe(true);
  page(2);
  await display();
  expect(onIndexChange).toHaveBeenLastCalledWith(2);
  act(() => pan().handlers.onUpdate({ translationY: -240 }));
  await end(true);
  expect(measure.mock.calls.map(([item]) => item.uri)).toEqual(['b.jpg', 'c.jpg']);
  expect(style('viewer-flight')).toMatchObject({ left: 240, top: 220, width: 100 });
  expect(onClose).toHaveBeenCalledTimes(1);
  act(close);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('keeps the pinch range, double taps to 2× and rejects pan, single tap and paging while zoomed', async () => {
  render();
  await layout();
  await display();
  const [twice, once] = taps();
  expect(twice.config.numberOfTaps).toBe(2);
  const fail = jest.fn();
  for (const tap of [once, twice]) {
    expect(tap.config.runOnJS).not.toBe(true);
    tap.handlers.onTouchesDown({ numberOfTouches: 2 }, { fail });
    tap.handlers.onEnd({}, false);
  }
  expect(fail).toHaveBeenCalledTimes(2);
  expect(mockZoom).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => twice.handlers.onEnd({ x: 145, y: 372 }, true));
  expect(mockZoom).toHaveBeenCalledWith({ scale: 2, translateX: 50, translateY: 50 }, true);
  expect(root().findByType(ResumableZoom).props).toMatchObject({ maxScale: 5, panEnabled: true });
  expect(pan().config.enabled).toBe(false);
  expect(list().scrollEnabled).toBe(false);
  act(() => once.handlers.onEnd({}, true));
  await end(true);
  page(2);
  expect(onClose).not.toHaveBeenCalled();
  expect(onIndexChange).toHaveBeenLastCalledWith(1);
  act(() => twice.handlers.onEnd({ x: 10, y: 20 }, true));
  expect(mockReset).toHaveBeenCalledWith(true);
  expect(pan().config.enabled).toBe(true);
  await act(async () => once.handlers.onEnd({}, true));
  expect(root().findByProps({ testID: 'viewer-controls' }).props.pointerEvents).toBe('none');
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => once.handlers.onEnd({}, true));
  expect(root().findByProps({ testID: 'viewer-controls' }).props.pointerEvents).toBe('box-none');
  expect(onClose).not.toHaveBeenCalled();
});

it('preserves the current work when rotating and when the library prepends or removes other items', async () => {
  render();
  await layout();
  await display();
  page(2);
  await layout(844, 390);
  expect(mockScroll).toHaveBeenLastCalledWith({ offset: 1688, animated: false });
  page(0, 390);
  expect(onIndexChange).toHaveBeenLastCalledWith(2);
  render([{ uri: 'new.jpg', kind: 'image' }, ...items]);
  expect(onIndexChange).toHaveBeenLastCalledWith(3);
  expect(mockScroll).toHaveBeenLastCalledWith({ offset: 2532, animated: false });
  render([items[1], items[2]]);
  expect(onIndexChange).toHaveBeenLastCalledWith(1);
  await display();
  await act(async () => close());
  expect(measure).toHaveBeenLastCalledWith(items[2]);
});

function deferMeasurement() {
  let finish!: (rect: ReturnType<typeof tile>) => void;
  measure.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  return () => act(async () => finish(tile(items[1])));
}
function holdTiming(progress: number) {
  let complete!: (finished: boolean) => void;
  jest.mocked(withTiming).mockImplementationOnce((_, __, callback) => {
    complete = callback as (finished: boolean) => void;
    return progress;
  });
  return () => act(() => complete(true));
}
it('reverses an opening from the halfway point and ignores its late completion', async () => {
  const finish = holdTiming(0.5);
  render();
  await layout();
  await display();
  expect(style('viewer-flight').width).toBe(245);
  await act(async () => close());
  expect(withTiming).toHaveBeenLastCalledWith(
    0,
    expect.objectContaining({ duration: Math.round(t.motion.returnWork * 0.675) }),
    expect.any(Function),
  );
  expect(measure).toHaveBeenCalledTimes(1);
  finish();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(style('viewer-flight').width).toBe(100);
});

it.each(['open', 'close', 'rotate', 'page', 'unmount'])(
  'ignores a late native measurement after %s interruption',
  async (event) => {
    const finish = deferMeasurement();
    render();
    await layout();
    await display();
    if (event === 'open') {
      mockReduced = true;
      render();
      mockReduced = false;
      render();
    } else if (event === 'close') act(close);
    else if (event === 'rotate') await layout(844, 390);
    else if (event === 'page') page(2);
    else {
      act(() => tree?.unmount());
      tree = undefined;
    }
    await finish();
    expect(withTiming).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(event === 'close' ? 1 : 0);
    if (event !== 'close' && event !== 'unmount') expect(style().opacity).toBe(1);
  },
);

it.each(['measurement', 'flight'])(
  'shows the current image if new results detach its origin during opening %s',
  async (stage) => {
    const finish = stage === 'measurement' ? deferMeasurement() : holdTiming(0.5);
    render();
    await layout();
    await display();
    expect(style().opacity).toBe(0);
    if (stage === 'flight') expect(style('viewer-flight').width).toBe(245);

    render(items, false);
    expect(style().opacity).toBe(1);
    expect(list().data[list().initialScrollIndex]).toBe(items[1]);
    expect(root().findAllByProps({ testID: 'viewer-flight' })).toHaveLength(0);
    await finish();
    expect(style().opacity).toBe(1);
    expect(withTiming).toHaveBeenCalledTimes(stage === 'measurement' ? 0 : 1);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => close());
    expect(measure).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  },
);

it.each(['measurement', 'flight'])(
  'finishes closing once if new results detach the origin during %s',
  async (stage) => {
    render();
    await layout();
    await display();
    const finish = stage === 'measurement' ? deferMeasurement() : holdTiming(0.5);
    await act(async () => close());
    expect(onClose).not.toHaveBeenCalled();
    if (stage === 'flight') expect(style('viewer-flight').width).toBe(245);

    render(items, false);
    expect(onClose).toHaveBeenCalledTimes(1);
    await finish();
    act(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(measure).toHaveBeenCalledTimes(2);
    expect(withTiming).toHaveBeenCalledTimes(stage === 'measurement' ? 1 : 2);
  },
);

it('discards an obsolete return frame when a new run replaces the results beneath the viewer', async () => {
  render();
  await layout();
  await display();
  act(() => pan().handlers.onUpdate({ translationY: -90 }));
  render(items, false);
  expect(root().findAllByProps({ testID: 'viewer-flight' })).toHaveLength(0);
  expect(style().opacity).toBe(1);
  await end(false);
  expect(style().transform[0].translateY).toBe(0);
  expect(style().opacity).toBe(1);
  expect(onClose).not.toHaveBeenCalled();
});

it('immediately finishes a live opening when motion is reduced and never replays the start', async () => {
  const finish = holdTiming(0.4);
  render();
  await layout();
  await display();
  expect(style('viewer-flight').width).toBe(216);
  mockReduced = true;
  render();
  expect(style().opacity).toBe(1);
  expect(root().findAllByProps({ testID: 'viewer-flight' })).toHaveLength(0);
  finish();
  mockReduced = false;
  render();
  await display();
  expect(style('viewer-flight').opacity).toBe(0);
  expect(withTiming).toHaveBeenCalledTimes(1);
  await act(async () => close());
  expect(measure).toHaveBeenCalledTimes(2);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('finishes a pending close once when Reduce Motion changes before measurement resolves', async () => {
  render();
  await layout();
  await display();
  const finish = deferMeasurement();
  act(close);
  expect(onClose).not.toHaveBeenCalled();
  mockReduced = true;
  render();
  expect(onClose).toHaveBeenCalledTimes(1);
  await finish();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(withTiming).toHaveBeenCalledTimes(1);
});

it('skips motion on startup and settles cancellation without scheduling a timing', async () => {
  mockReduced = true;
  render();
  await layout();
  await display();
  expect(style().opacity).toBe(1);
  act(() => pan().handlers.onUpdate({ translationY: -200 }));
  await end(false);
  expect(style().transform[0].translateY).toBe(0);
  await end(true);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(measure).not.toHaveBeenCalled();
  expect(withTiming).not.toHaveBeenCalled();
});

it('deletes only once, keeps a failed confirmation for retry, then shows next, previous and finally closes', async () => {
  render();
  await layout();
  await display();
  const ask = () => act(() => root().findByType(ViewerOverflowMenu).props.onSelect('delete'));
  const confirm = () => root().findByType(ConfirmDialog).props;
  ask();
  expect(pan().config.enabled).toBe(false);
  onDelete.mockRejectedValueOnce(new Error('disk'));
  await act(async () => {
    const remove = confirm().onConfirm;
    await Promise.all([remove(), remove()]);
  });
  expect(onDelete).toHaveBeenCalledTimes(1);
  expect(confirm().isOpen).toBe(true);
  expect(confirm().error).toMatch(/Try again/);
  await act(async () => confirm().onConfirm());
  expect(confirm().isOpen).toBe(false);
  render([items[0], items[2]]);
  expect(list().initialScrollIndex).toBe(1);
  ask();
  await act(async () => confirm().onConfirm());
  render([items[0]]);
  expect(list().initialScrollIndex).toBe(0);
  ask();
  await act(async () => confirm().onConfirm());
  render([]);
  expect(onDelete.mock.calls.map(([item]) => item.uri)).toEqual(['b.jpg', 'b.jpg', 'c.jpg', 'a.jpg']);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('falls back to the pager when a recycled tile never replies', async () => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
  try {
    deferMeasurement();
    render();
    await layout();
    await display();
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    expect(style().opacity).toBe(1);
    expect(style('viewer-flight').opacity).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

it('does not snap back mid-swipe when unrelated output saves rebuild or append to the list', async () => {
  render();
  await layout();
  await display();
  mockScroll.mockClear();
  render(items.map((item) => ({ ...item })));
  render([...items, { uri: 'later.png', kind: 'image' }]);
  expect(mockScroll).not.toHaveBeenCalled();
  page(2);
  expect(onIndexChange).toHaveBeenLastCalledWith(2);
  expect(mockScroll).not.toHaveBeenCalled();
});

it('follows the selected id if a same-URL output is inserted, including the closing measurement', async () => {
  const old = { uri: 'shared.jpg', kind: 'image' as const, assetId: 'old' };
  const newer = { ...old, assetId: 'new' };
  render([items[0], old]);
  await layout();
  await display();
  render([items[0], newer, old]);
  expect(onIndexChange).toHaveBeenLastCalledWith(2);
  expect(mockScroll).toHaveBeenLastCalledWith({ offset: 780, animated: false });
  await display();
  await act(async () => close());
  expect(measure).toHaveBeenLastCalledWith(old);
});

it('lays out the invisible grid image before waiting for its first native display', async () => {
  render();
  await layout();
  expect(style('viewer-flight').opacity).toBe(0);
  expect(style('viewer-flight').width).toBeGreaterThan(0);
  expect(style('viewer-flight').height).toBeGreaterThan(0);
  await display();
});

const fittedTile = { x: 35, y: 240, width: 320, height: 240 };

function flushUI() {
  const frame = mockUI;
  mockUI = undefined;
  act(() => frame?.forEach((write) => write()));
}

function flushRN() {
  const callbacks = mockRN;
  mockRN = undefined;
  act(() => callbacks?.forEach((notify) => notify()));
}

it.each(['measurement', 'image'])(
  'keeps Results visible until the first visible UI step with %s first',
  async (first) => {
    const measureLater = first === 'image' ? deferMeasurement() : undefined;
    const land = holdTiming(0.05);
    render(items, true, true);
    await layout(402, 874);
    mockUI = [];
    await display();
    if (measureLater) await measureLater();
    // 895 showed a black frame here: the image had decoded, but its wrapper
    // was still transparent and the underlying result had already vanished.
    expect({ front: style().opacity, back: Number(!onImagePresented.mock.calls.length) }).toEqual({
      front: 0,
      back: 1,
    });
    mockRN = [];
    flushUI();
    expect(style().opacity).toBe(1);
    expect(onImagePresented).not.toHaveBeenCalled();
    flushRN();
    expect(onImagePresented).toHaveBeenCalledWith(items[1]);
    land();
    expect(onImagePresented).toHaveBeenCalledTimes(1);
  },
);

it('does not hide the original just because the fitted transform has been queued at zero progress', async () => {
  const land = holdTiming(0);
  render(items, true, true);
  await layout();
  await display();
  expect(style().opacity).toBe(1);
  expect(onImagePresented).not.toHaveBeenCalled();
  act(close);
  land();
  expect(onImagePresented).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('waits for full opacity if an offscreen result has to fade in instead', async () => {
  measure.mockResolvedValueOnce({ ...fittedTile, x: 450 });
  const land = holdTiming(0.4);
  render(items, true, true);
  await layout();
  await display();
  expect(style().opacity).toBe(0.4);
  expect(onImagePresented).not.toHaveBeenCalled();
  mockReduced = true;
  render(items, true, true);
  land();
  expect(style().opacity).toBe(1);
  expect(onImagePresented.mock.calls).toEqual([[items[1]]]);
});

it.each(['back', 'swipe'])(
  'ignores a queued first frame after immediate %s before the animation starts',
  async (action) => {
    const land = holdTiming(0.05);
    render(items, true, true);
    await layout();
    mockUI = [];
    await display();
    if (action === 'back') act(close);
    else await end(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    flushUI();
    land();
    expect(onImagePresented).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  },
);

it.each(['same URL', 'next run'])(
  'never covers the wrong result if the first UI notification arrives after %s',
  async (change) => {
    const first = { uri: 'shared.png', kind: 'image' as const, assetId: 'A' };
    const second = { ...first, assetId: 'B' };
    const data = [items[0], first, second];
    const land = holdTiming(0.2);
    render(data, true, true);
    await layout();
    mockRN = [];
    await display();
    expect(mockRN).toHaveLength(1);
    if (change === 'same URL') page(2);
    else render(data, false, true);
    flushRN();
    land();
    expect(onImagePresented).not.toHaveBeenCalled();
    await display();
    if (change === 'same URL') expect(onImagePresented.mock.calls).toEqual([[second]]);
    else expect(onImagePresented).not.toHaveBeenCalled();
  },
);

it('waits for a visible pager when Reduce Motion interrupts the pending UI writes', async () => {
  const land = holdTiming(0.05);
  render(items, true, true);
  await layout();
  mockUI = [];
  await display();
  mockReduced = true;
  render(items, true, true);
  expect(style().opacity).toBe(0);
  expect(onImagePresented).not.toHaveBeenCalled();
  flushUI();
  land();
  expect(style().opacity).toBe(1);
  expect(onImagePresented.mock.calls).toEqual([[items[1]]]);
});

it('waits for the actual image if the reduced-motion pager is already visible', async () => {
  mockReduced = true;
  render(items, true, true);
  await layout();
  expect(style().opacity).toBe(1);
  expect(onImagePresented).not.toHaveBeenCalled();
  await display();
  expect(onImagePresented.mock.calls).toEqual([[items[1]]]);
  expect(withTiming).not.toHaveBeenCalled();
});

it('keeps the original covered through an early upward drag, cancellation and reversal', async () => {
  const land = holdTiming(0.2);
  render(items, true, true);
  await layout();
  await display();
  const rest = style().transform[0].translateY;
  act(() => {
    pan().handlers.onStart();
    pan().handlers.onUpdate({ translationY: -240 });
  });
  expect(style().transform[0].translateY).toBeLessThan(rest);
  expect(style().transform[0].translateY).toBeGreaterThan(tile(items[1]).y + 50 - 844 / 2);
  expect(onImagePresented.mock.calls).toEqual([[items[1]]]);
  await end(false);
  expect(style().transform[0].translateY).toBe(0);
  expect(onClose).not.toHaveBeenCalled();
  act(() => pan().handlers.onUpdate({ translationY: -240 }));
  const finish = holdTiming(0.1);
  await end(true);
  expect(style().opacity).toBe(1);
  expect(onClose).not.toHaveBeenCalled();
  expect(onImagePresented.mock.calls).toEqual([[items[1]]]);
  finish();
  land();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('uses a single fitted page to expand and return from the dragged position, including a cancelled swipe', async () => {
  measure.mockResolvedValueOnce(fittedTile).mockResolvedValueOnce(fittedTile);
  const land = holdTiming(0.5);
  const progress = resultTimeline();
  render(items, true, true, progress);
  await layout();
  expect(onImagePresented).not.toHaveBeenCalled();
  expect(root().findAllByType(Image)).toHaveLength(1);
  await display();
  expect(onImagePresented).toHaveBeenCalledWith(items[1]);
  expect(style()).toMatchObject({
    opacity: 1,
    transform: [{ translateY: -31 }, { translateX: 0 }, { scale: 355 / 390 }],
  });
  progress.set(1);
  land();
  act(() => pan().handlers.onUpdate({ translationY: -240 }));
  await end(false);
  expect(style().transform[0].translateY).toBe(0);
  expect(onClose).not.toHaveBeenCalled();
  expect(onImagePresented).toHaveBeenCalledTimes(1);
  act(() => pan().handlers.onUpdate({ translationY: -240 }));
  const finish = holdTiming(progress.get() / 2);
  await end(true);
  // At half of the remaining travel, centre and size are both between
  // the held frame and its source, not above the source.
  expect(style().opacity).toBe(1);
  expect(style().transform[0].translateY).toBeCloseTo(-62 * (1 - 0.5 * Math.exp(-240 / 170)));
  expect(style().transform[1].translateX).toBeCloseTo(0);
  expect(style().transform[2].scale).toBeCloseTo((320 + 70 * 0.5 * Math.exp(-240 / 170)) / 390);
  expect(onClose).not.toHaveBeenCalled();
  finish();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('ignores a delayed display from another work at the same URL and a detached job', async () => {
  const first = { uri: 'same.png', kind: 'image' as const, assetId: '6' };
  const second = { ...first, assetId: '7' };
  const data = [items[0], first, second];
  render(data, true, true);
  await layout();
  const firstDisplay = root().findAllByType(Image)[0].props.onDisplay;
  page(2);
  act(() => firstDisplay());
  expect(onImagePresented).not.toHaveBeenCalled();
  await display();
  expect(onImagePresented).toHaveBeenCalledTimes(1);
  expect(onImagePresented).toHaveBeenLastCalledWith(second);
  render(data, false, true);
  await display();
  expect(onImagePresented).toHaveBeenCalledTimes(1);
  await act(async () => close());
  expect(measure).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('reverses a portrait opening without a second copy, preserving the current drag and the source centre', async () => {
  const origin = { x: 27, y: 200, width: 333, height: 444 };
  measure.mockResolvedValueOnce(origin);
  const land = holdTiming(0.5);
  render(items, true, true);
  await layout(402, 874);
  await act(async () => {
    const image = root().findByType(Image);
    image.props.onLoad({ source: { width: 600, height: 800 } });
    image.props.onDisplay();
  });
  expect(style().transform).toEqual([{ translateY: -7.5 }, { translateX: -3.75 }, { scale: 367.5 / 402 }]);
  act(() => {
    pan().handlers.onStart();
    pan().handlers.onUpdate({ translationY: -150 });
  });
  expect(style().transform[0].translateY).toBeGreaterThan(-15);
  expect(style().transform[0].translateY).toBeLessThan(-7.5);
  expect(style().transform[2].scale).toBeGreaterThan(333 / 402);
  await end(true);
  expect(style().transform).toEqual([{ translateY: -15 }, { translateX: -7.5 }, { scale: 333 / 402 }]);
  land();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(measure).toHaveBeenCalledTimes(1);
  expect(onImagePresented).toHaveBeenCalledTimes(1);
});

it.each(['reduce', 'next job'])('settles the fitted page once on %s and discards the old landing', async (change) => {
  measure.mockResolvedValueOnce(fittedTile);
  const land = holdTiming(0.5);
  render(items, true, true);
  await layout();
  await display();
  mockReduced = change === 'reduce';
  render(items, mockReduced, true);
  land();
  expect(style().opacity).toBe(1);
  expect(style().transform[0].translateY).toBe(0);
  expect(onImagePresented).toHaveBeenCalledTimes(1);
  await act(async () => close());
  expect(measure).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
  if (mockReduced) expect(withTiming).toHaveBeenCalledTimes(1);
});

it('does not borrow a delayed grid display to fly a different asset at the same address', async () => {
  const first = { uri: 'same-grid.png', kind: 'image' as const, assetId: '6' };
  const second = { ...first, assetId: '7' };
  render([items[0], first, second]);
  await layout();
  const old = root()
    .findAllByType(Image)
    .find((image) => image.props.contentFit === 'cover')!;
  const { onLoad, onDisplay } = old.props;
  page(2);
  act(() => {
    onLoad({ source: { width: 800, height: 600 } });
    onDisplay();
  });
  await act(async () => close());
  expect(measure).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('turning back after the close threshold keeps the photo and lets a new drag catch the return', async () => {
  measure.mockResolvedValueOnce(fittedTile);
  render(items, true, true);
  await layout();
  await display();
  const drag = pan().handlers;
  act(() => {
    drag.onStart();
    drag.onUpdate({ translationY: -252 });
    drag.onUpdate({ translationY: -188 });
  });
  // A pending snap back is half-way restored when the user grabs again.
  jest.mocked(withTiming).mockImplementationOnce(() => Math.exp(-93 / 170));
  await act(async () => drag.onEnd({ translationY: -188, velocityY: 47 }, true));
  expect(onClose).not.toHaveBeenCalled();
  const held = style().transform[0].translateY;
  expect(held).toBeGreaterThan(-62);
  expect(held).toBeLessThan(0);
  act(() => {
    drag.onStart();
    drag.onUpdate({ translationY: 0 });
  });
  expect(style().transform[0].translateY).toBeCloseTo(held);
  act(() => drag.onUpdate({ translationY: -98 }));
  expect(style().transform[0].translateY).toBeLessThan(held);
  await act(async () => drag.onEnd({ translationY: -98, velocityY: 0 }, true));
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('scrubs the newly visible page toward its own measured rectangle after a horizontal swipe', async () => {
  const third = { x: 40, y: 452, width: 300, height: 225 };
  measure.mockResolvedValueOnce(fittedTile).mockResolvedValueOnce(third).mockResolvedValueOnce(third);
  render(items, true, true);
  await layout();
  await display();
  page(2);
  await display();
  expect(measure).toHaveBeenLastCalledWith(items[2]);
  act(() => pan().handlers.onUpdate({ translationY: -84.4 }));
  const transform = style().transform;
  // The source is below the centre of the screen. Do not chase a fixed upward vector.
  expect(transform[0].translateY).toBeCloseTo((452 + 225 / 2 - 844 / 2) * (1 - Math.exp(-84.4 / 170)));
  expect(transform[1].translateX).toBeCloseTo((40 + 300 / 2 - 390 / 2) * (1 - Math.exp(-84.4 / 170)));
  expect(transform[2].scale).toBeCloseTo(1 - (1 - 300 / 390) * (1 - Math.exp(-84.4 / 170)));
  expect(root().findAllByType(Image)).toHaveLength(1);
  await end(false);
  expect(style().transform[0].translateY).toBe(0);
  await act(async () => close());
  expect(measure).toHaveBeenLastCalledWith(items[2]);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('moves the counter but never swaps the flying image or commits a new origin while held', async () => {
  const old = { ...items[1], assetId: 'old' };
  const next = { ...old, assetId: 'next' };
  render([items[0], old, next]);
  await layout();
  await display();
  const flight = () => root().findByProps({ testID: 'viewer-flight' }).findByType(Image);
  const original = flight();
  mockScroll.mockClear();
  dragTo(1, 'onScrollBeginDrag');
  dragTo(1.6247);
  expect(front()).toBe(3);
  expect(list().scrollEnabled).toBe(true);
  expect(pan().config.enabled).toBe(false);
  dragTo(1.3753);
  expect(front()).toBe(2);
  dragTo(1.6247);
  dragTo(1.6247, 'onScrollEndDrag');
  dragTo(1.81);
  expect(flight()).toBe(original);
  expect(onIndexChange.mock.calls).toEqual([[1]]);
  expect(mockScroll).not.toHaveBeenCalled();
  page(2);
  await display();
  expect(front()).toBe(3);
  expect(onIndexChange.mock.calls).toEqual([[1], [2]]);
  await end(true);
  expect(measure).toHaveBeenLastCalledWith(next);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('keeps a playing clip through a held crossing, an edge and reversal, then pauses once after landing', async () => {
  mockNeighbours = true;
  const clip = { uri: 'clip.mov', kind: 'video' as const, assetId: 'clip' };
  render([items[0], clip, items[2]], false);
  await layout();
  expect(mockVideoPlay).toHaveBeenCalledTimes(1);
  dragTo(1, 'onScrollBeginDrag');
  dragTo(1.6247);
  expect(front()).toBe(3);
  dragTo(1.999);
  dragTo(1.37);
  dragTo(1, 'onScrollEndDrag');
  expect(front()).toBe(2);
  expect(mockVideoPlay).toHaveBeenCalledTimes(1);
  expect(mockCreatePlayer).toHaveBeenCalledTimes(1);
  expect(mockVideoPause).not.toHaveBeenCalled();
  expect(onIndexChange.mock.calls).toEqual([[1]]);
  dragTo(1, 'onScrollBeginDrag');
  dragTo(1.6247);
  dragTo(2, 'onScrollEndDrag');
  expect(onIndexChange.mock.calls).toEqual([[1], [2]]);
  expect(mockVideoPlay).toHaveBeenCalledTimes(1);
  expect(mockVideoPause).toHaveBeenCalledTimes(1);
});

it('ignores the initial zero offset, late layout events and a new scroll while zoomed', async () => {
  render();
  await layout();
  await display();
  dragTo(0);
  expect(front()).toBe(2);
  dragTo(1.6247, 'onScroll', 844);
  expect(front()).toBe(2);
  act(() => taps()[0].handlers.onEnd({ x: 100, y: 110 }, true));
  dragTo(1.6247);
  expect(front()).toBe(2);
  expect(list().scrollEnabled).toBe(false);
  expect(onIndexChange.mock.calls).toEqual([[1]]);
});

it('resizes a held turn to the visible page and ignores momentum from the old width', async () => {
  render();
  await layout();
  await display();
  mockScroll.mockClear();
  dragTo(1, 'onScrollBeginDrag');
  dragTo(1.6247);
  expect(front()).toBe(3);
  await layout(844, 390);
  expect(mockScroll.mock.calls).toEqual([[{ offset: 1688, animated: false }]]);
  dragTo(1, 'onMomentumScrollEnd', 390);
  expect(front()).toBe(3);
  expect(onIndexChange.mock.calls).toEqual([[1], [2]]);
});

it.each(['web', 'android'] as const)(
  'the History video viewer handles back only once on %s without a parallel hardware listener',
  async (os) => {
    const platform = jest.replaceProperty(Platform, 'OS', os);
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const keys = new Set<(event: Partial<KeyboardEvent>) => void>();
    const remove = jest.fn();
    const subscribe = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        addEventListener: (name: string, handler: (event: Partial<KeyboardEvent>) => void) => {
          if (name === 'keydown') keys.add(handler);
        },
        removeEventListener: (name: string, handler: (event: Partial<KeyboardEvent>) => void) => {
          if (name === 'keydown') keys.delete(handler);
        },
      },
    });
    try {
      render([items[0], { uri: 'history.mov', kind: 'video', assetId: 'video' }], false);
      await layout();
      expect(mockVideoPlay).toHaveBeenCalledTimes(1);
      if (os === 'web') {
        expect(subscribe).not.toHaveBeenCalled();
        expect(keys.size).toBe(1);
        const preventDefault = jest.fn();
        const escape = (event: Partial<KeyboardEvent> = {}) =>
          keys.forEach((handler) => handler({ key: 'Escape', preventDefault, ...event }));
        act(() => {
          escape({ defaultPrevented: true });
          escape({ repeat: true });
          escape({ isComposing: true });
        });
        expect(onClose).not.toHaveBeenCalled();
        await act(async () => {
          escape();
          escape();
        });
        expect(preventDefault).toHaveBeenCalled();
      } else {
        expect(keys.size).toBe(0);
        expect(subscribe).not.toHaveBeenCalled();
        const back = root().findByType(Modal).props.onRequestClose;
        await act(async () => {
          back();
          back();
        });
      }
      expect(onClose).toHaveBeenCalledTimes(1);
      act(() => tree?.unmount());
      tree = undefined;
      expect(keys.size).toBe(0);
      expect(remove).not.toHaveBeenCalled();
    } finally {
      act(() => tree?.unmount());
      tree = undefined;
      subscribe.mockRestore();
      platform.restore();
      if (original) Object.defineProperty(globalThis, 'document', original);
      else Reflect.deleteProperty(globalThis, 'document');
    }
  },
);

// The source image and toolbar use the very same mutable as the viewer.
// Hold the UI queue and the callbacks to React independently.
function resultTimeline() {
  let value = 0;
  return {
    get: () => value,
    set: (next: number) => {
      const apply = () => {
        value = next;
        mockReaction?.();
      };
      if (mockUI) mockUI.push(apply);
      else apply();
    },
  } as SharedValue<number>;
}

it.each([
  { shape: 'portrait', w: 600, h: 800, source: { x: 31.3125, y: 124, width: 339.375, height: 452.5 } },
  { shape: 'landscape', w: 1600, h: 900, source: { x: 20, y: 248.4375, width: 362, height: 203.625 } },
])(
  'one $shape second result owns the visible frame during delayed display, UI writes and JS callbacks',
  async ({ w, h, source }) => {
    const progress = resultTimeline();
    const data = [items[0], { uri: 'second.jpg', kind: 'image' as const, assetId: 'second' }];
    measure.mockResolvedValueOnce(source);
    const land = holdTiming(0.574);
    render(data, true, true, progress);
    await layout(402, 874);
    const image = root().findByType(Image);
    act(() => image.props.onLoad({ source: { width: w, height: h } }));
    expect(withTiming).not.toHaveBeenCalled();
    expect(style().opacity).toBe(0);
    mockUI = [];
    await act(async () => image.props.onDisplay());
    expect(progress.get()).toBe(0);
    expect(style().opacity).toBe(0);
    mockRN = [];
    flushUI();
    expect(progress.get()).toBe(0.574);
    expect(style().opacity).toBe(1);
    expect(onImagePresented).not.toHaveBeenCalled();
    const [y, x, scale] = style().transform;
    expect(scale.scale * 402).toBeCloseTo(source.width + (402 - source.width) * 0.574);
    expect(x.translateX).toBeCloseTo(0);
    expect(y.translateY).toBeCloseTo((source.y + source.height / 2 - 437) * 0.426);
    const transformed = style();
    flushRN();
    expect(style()).toEqual(transformed);
    mockRN = [];
    await act(async () => close());
    expect(progress.get()).toBe(0);
    expect(style().opacity).toBe(0);
    expect(onClose).not.toHaveBeenCalled();
    expect(style().transform[2].scale * 402).toBeCloseTo(source.width);
    expect(style().transform[0].translateY).toBeCloseTo(source.y + source.height / 2 - 437);
    flushRN();
    land();
    expect(onClose).toHaveBeenCalledTimes(1);
  },
);

it.each([false, true])(
  'keeps the second portrait between its two frames through a 412pt swipe, short drag first %s',
  async (short) => {
    const progress = resultTimeline();
    const source = { x: 31.3125, y: 124, width: 339.375, height: 452.5 };
    measure.mockResolvedValueOnce(source).mockResolvedValueOnce(source);
    render(items, true, true, progress);
    await layout(402, 874);
    const image = root().findByType(Image);
    act(() => image.props.onLoad({ source: { width: 600, height: 800 } }));
    await act(async () => image.props.onDisplay());
    const drag = pan().handlers;
    const frame = () => {
      const { opacity, transform } = style();
      const width = transform[2].scale * 402;
      const y = 437 + transform[0].translateY - (width * 2) / 3;
      expect(opacity).toBe(1);
      expect(width).toBeGreaterThan(source.width);
      expect(width).toBeLessThan(402);
      expect(y).toBeGreaterThan(source.y);
      expect(y).toBeLessThan(169);
      return width;
    };
    if (short) {
      act(() => {
        drag.onStart();
        drag.onUpdate({ translationY: -64 });
      });
      frame();
      await act(async () => drag.onEnd({ translationY: -64, velocityY: 0 }, true));
      expect(style().transform).toEqual([{ translateY: 0 }, { scale: 1 }]);
      expect(onClose).not.toHaveBeenCalled();
    }
    act(() => drag.onStart());
    let width = 402;
    for (const distance of [32, 86, 175, 294, 412]) {
      act(() => drag.onUpdate({ translationY: -distance }));
      const next = frame();
      expect(next).toBeLessThan(width);
      width = next;
    }
    const held = style();
    const k = Math.exp(-412 / 170);
    expect(progress.get()).toBeCloseTo(k);
    const finish = holdTiming(k);
    await end(true, -412);
    expect(style()).toEqual(held);
    for (const fraction of [0.67, 0.33, 0.001]) {
      act(() => progress.set(fraction * k));
      expect(frame()).toBeCloseTo(source.width + (width - source.width) * fraction);
    }
    act(() => progress.set(0));
    expect(style().transform[2].scale * 402).toBeCloseTo(source.width);
    expect(style().opacity).toBe(0);
    finish();
    expect(onClose).toHaveBeenCalledTimes(1);
  },
);

it('keeps a reduced-motion result still while tracking upward intent and reversal', async () => {
  mockReduced = true;
  const progress = resultTimeline();
  render(items, true, true, progress);
  await layout(402, 874);
  await display();
  const drag = pan().handlers;
  const open = style();
  act(() => {
    drag.onStart();
    drag.onUpdate({ translationY: -412 });
  });
  expect(style()).toEqual(open);
  act(() => drag.onUpdate({ translationY: -210 }));
  await act(async () => drag.onEnd({ translationY: -210, velocityY: 32 }, true));
  expect(onClose).not.toHaveBeenCalled();
  act(() => {
    drag.onStart();
    drag.onUpdate({ translationY: -412 });
  });
  await end(true, -412);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(withTiming).not.toHaveBeenCalled();
});

it.each([false, true])('a display before modal presentation cannot hide the result, reduced %s', async (reduced) => {
  mockReduced = reduced;
  const progress = resultTimeline();
  render(items, true, true, progress, false);
  await layout();
  await display();
  expect(progress.get()).toBe(0);
  expect(style().opacity).toBe(0);
  expect(withTiming).not.toHaveBeenCalled();
  await act(async () => render(items, true, true, progress, true));
  expect(progress.get()).toBe(1);
  expect(style().opacity).toBe(1);
  expect(withTiming).toHaveBeenCalledTimes(reduced ? 0 : 1);
  await act(async () => close());
  expect(progress.get()).toBe(0);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each(['back', 'decode error'])('returns to the still-visible result on %s before native display', async (event) => {
  const progress = resultTimeline();
  render(items, true, true, progress);
  await layout();
  const image = root().findByType(Image);
  await act(async () => (event === 'back' ? close() : image.props.onError()));
  await display();
  expect(progress.get()).toBe(0);
  expect(style().opacity).toBe(0);
  expect(withTiming).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('a finger can interrupt the expansion, return to it and close from the same geometry', async () => {
  const progress = resultTimeline();
  const land = holdTiming(0.48);
  measure.mockResolvedValueOnce(fittedTile).mockResolvedValueOnce(fittedTile);
  render(items, true, true, progress);
  await layout();
  await display();
  const drag = pan().handlers;
  const start = style().transform;
  act(() => drag.onStart());
  expect(style().transform).toEqual(start);
  act(() => drag.onUpdate({ translationY: -84.4 }));
  expect(style().transform[2].scale).toBeCloseTo((320 + 70 * 0.48 * Math.exp(-84.4 / 170)) / 390);
  expect(progress.get()).toBeCloseTo(0.48 * Math.exp(-84.4 / 170));
  await act(async () => drag.onEnd({ translationY: -84.4, velocityY: 0 }, false));
  expect(progress.get()).toBe(1);
  // Once landed the page no longer needs the horizontal anchor transform.
  expect(style().transform).toEqual([{ translateY: 0 }, { scale: 1 }]);
  expect(onClose).not.toHaveBeenCalled();
  land();
  await end(true);
  expect(progress.get()).toBe(0);
  expect(style().opacity).toBe(0);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('commits a swipe before the Results opening lands, without letting another touch freeze the return', async () => {
  const progress = resultTimeline();
  const writes = jest.spyOn(progress, 'set');
  const firstLanding = holdTiming(0.48);
  measure.mockResolvedValueOnce(fittedTile);
  render(items, true, true, progress);
  await layout();
  await display();
  const drag = pan().handlers;
  act(() => {
    drag.onStart();
    drag.onUpdate({ translationY: -84.4 });
  });
  const held = style().transform;
  const finishReturn = holdTiming(0.24);
  await act(async () => drag.onEnd({ translationY: -84.4, velocityY: -1100 }, true));
  expect(withTiming).toHaveBeenLastCalledWith(
    0,
    expect.objectContaining({
      duration: Math.round((0.35 + 0.65 * 0.48 * Math.exp(-84.4 / 170)) * t.motion.returnWork),
    }),
    expect.any(Function),
  );
  expect(style().transform[2].scale).toBeLessThan(held[2].scale);
  expect(style().transform[2].scale).toBeCloseTo((320 + 70 * 0.24) / 390);
  expect(measure).toHaveBeenCalledTimes(1);
  firstLanding();
  expect(onClose).not.toHaveBeenCalled();
  writes.mockClear();
  act(() => {
    drag.onStart();
    drag.onUpdate({ translationY: -40 });
    drag.onEnd({ translationY: -40, velocityY: 30 }, false);
  });
  expect(writes).not.toHaveBeenCalled();
  act(() => progress.set(0));
  finishReturn();
  expect(style().opacity).toBe(0);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each(['layout', 'display'])(
  'a paired photo and button use their exact starting sizes when %s comes last',
  async (last) => {
    mockSaved = true;
    const progress = resultTimeline();
    const land = holdTiming(0.01);
    measure.mockResolvedValueOnce(fittedTile);
    render([items[0], { ...items[1], assetId: 'saved-second' }], true, true, progress);
    await layout(402, 874);
    const capsule = () => root().findByProps({ testID: 'viewer-reuse-position' });
    const supplyLayout = () =>
      act(async () => capsule().parent!.props.onLayout({ nativeEvent: { layout: { width: 164.25, height: 52 } } }));
    await (last === 'layout' ? display() : supplyLayout());
    expect(progress.get()).toBe(0);
    expect(style().opacity).toBe(0);
    expect(capsule().props.style.read().opacity).toBe(0);
    await (last === 'layout' ? supplyLayout() : display());
    expect(progress.get()).toBe(0.01);
    expect(style().opacity).toBe(1);
    const {
      opacity,
      transform: [x, , scale],
    } = capsule().props.style.read();
    expect(opacity).toBe(1);
    const w = scale.scaleX * 164.25;
    expect(w).toBeCloseTo(196.672 - (196.672 - 164.25) * 0.01);
    expect(381 - 164.25 / 2 + x.translateX + w / 2).toBeCloseTo(381);
    await act(async () => close());
    land();
    expect(progress.get()).toBe(0);
    expect(onClose).toHaveBeenCalledTimes(1);
  },
);
