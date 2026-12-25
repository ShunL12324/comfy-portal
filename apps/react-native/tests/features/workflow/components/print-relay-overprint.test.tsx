import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet, View } from 'react-native';
import { useEffect, useRef } from 'react';
import { designColors } from '@/constants/design-tokens';
import { PrintRelay, usePrintRelay, usePrintSlot, workflowPlate } from '@/features/workflow/components/print-relay';

jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => false }));
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => 'light' }));
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require('react');
    React.useEffect(effect, [effect]);
  },
}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'LinearGradient' }));
jest.mock('@/features/workflow/components/workflow-print', () => ({ WorkflowPrint: 'WorkflowPrint' }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  cancelAnimation: jest.fn(),
  Easing: { bezier: () => (v: number) => v },
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: number) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require('react');
    const ref = React.useRef({ value: v });
    return React.useMemo(
      () => ({
        get: () => ref.current.value,
        set: (next: number) => {
          ref.current.value = next;
        },
      }),
      [],
    );
  },
  withTiming: (to: number) => to,
}));

const fromBox = { x: 204, y: 580, width: 168, height: 150 };
const toBox = { x: 21, y: 120, width: 58, height: 72.5 };

function Harness({
  showCover,
  showShelf = true,
  onReady,
}: {
  showCover: boolean;
  showShelf?: boolean;
  onReady: (relay: ReturnType<typeof usePrintRelay>) => void;
}) {
  const relay = usePrintRelay();
  const shelfRef = useRef<View>(null);
  const coverRef = useRef<View>(null);
  const id = workflowPlate('s', 'untitled', 'rev');
  const shelf = usePrintSlot('shelf', showShelf ? id : undefined, undefined, shelfRef, 16, {
    pattern: showShelf ? 'untitled' : undefined,
    frame: async () => fromBox,
  });
  const cover = usePrintSlot('cover', showCover ? id : undefined, undefined, coverRef, 10, {
    pattern: showCover ? 'untitled' : undefined,
    frame: async () => toBox,
  });
  useEffect(() => {
    onReady(relay);
  }, [relay, onReady]);
  return (
    <>
      {showShelf && <View ref={shelfRef}>{shelf.register}</View>}
      {showCover && <View ref={coverRef}>{cover.register}</View>}
    </>
  );
}

let queued: Map<number, FrameRequestCallback>;
let nextFrameId: number;
const realRaf = global.requestAnimationFrame;
const realCancel = global.cancelAnimationFrame;

const flushFrame = () => {
  const batch = Array.from(queued.entries());
  queued.clear();
  for (const [, cb] of batch) cb(0);
};

beforeEach(() => {
  jest.useFakeTimers();
  queued = new Map();
  nextFrameId = 1;
  global.requestAnimationFrame = (cb) => {
    const id = nextFrameId++;
    queued.set(id, cb);
    return id;
  };
  global.cancelAnimationFrame = (id) => {
    if (id != null) queued.delete(id);
  };
});
afterEach(() => {
  global.requestAnimationFrame = realRaf;
  global.cancelAnimationFrame = realCancel;
  jest.clearAllTimers();
  jest.useRealTimers();
});

it('keeps the paper backdrop across the editor swap frame on shelf-to-cover entry only, without changing return handoff', async () => {
  let relay: ReturnType<typeof usePrintRelay> = null;
  let tree!: ReactTestRenderer;
  const render = (showCover: boolean, showShelf = true) => {
    const el = (
      <PrintRelay>
        <Harness showCover={showCover} showShelf={showShelf} onReady={(r) => (relay = r)} />
      </PrintRelay>
    );
    act(() => {
      if (tree) tree.update(el);
      else tree = create(el, { createNodeMock: () => ({}) });
    });
  };
  render(false, true);
  const id = workflowPlate('s', 'untitled', 'rev');
  await act(async () => {
    relay!.enter({ place: 'shelf', id, pattern: 'untitled' }, () => {
      render(true, false);
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  const overlay = () => tree.root.findByProps({ testID: 'print-relay' });
  // Landing `to` has already resolved so taps are not blocked, while the paper backdrop
  // still covers the native-stack swap until two post-route frames settle.
  expect(overlay().props.pointerEvents).toBe('none');
  expect(StyleSheet.flatten(overlay().props.style).backgroundColor).toBe(designColors.light.paper);
  act(() => {
    flushFrame();
  });
  expect(StyleSheet.flatten(overlay().props.style).backgroundColor).toBe(designColors.light.paper);
  act(() => {
    flushFrame();
  });
  expect(StyleSheet.flatten(overlay().props.style).backgroundColor).toBe('transparent');

  // Returning (`work.place === 'shelf'`) keeps its existing immediate transparent handoff.
  await act(async () => {
    relay!.pop(id, 'cover', () => {
      render(false, true);
    });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(StyleSheet.flatten(overlay().props.style).backgroundColor).toBe('transparent');
  act(() => tree.unmount());
});
