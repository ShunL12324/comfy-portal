import { ExposureMask } from '../exposure-mask';
import { type ReactElement, type Ref, useImperativeHandle, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { pairPose } from '../run-composition';

export interface PrintStripHandle {
  setPage: (page: number, related?: boolean) => void;
  setPageWithoutAnimation: (page: number) => void;
}

interface StripProps {
  ref: Ref<PrintStripHandle>;
  initialPage: number;
  resultsKey: string;
  reduced: boolean;
  automatic?: boolean;
  onPage: (owner: string, page: number, landed: boolean) => void;
  onDrag: (owner: string) => void;
  children: ReactElement[];
}

interface Pair {
  related?: boolean;
  left: number;
  right: number;
}

function active(pair: Pair, p: number) {
  'worklet';
  return p < 0.5 ? pair.left : pair.right;
}

/** A long jump only presents the two requested works. A reversal within
 * that pair keeps both in their current positions. */
export function turnTo(pair: Pair, p: number, page: number) {
  'worklet';
  if (page === pair.left || page === pair.right) return { pair, p };
  const start = active(pair, p);
  return start < page ? { pair: { left: start, right: page }, p: 0 } : { pair: { left: page, right: start }, p: 1 };
}

export function dragPair(pair: Pair, p: number, delta: number, last: number) {
  'worklet';
  const left = pair.left,
    right = pair.right;
  const next = p + delta;
  if (next < 0 && left > 0) return { pair: { left: left - 1, right: left }, p: Math.max(0, 1 + next) };
  if (right > last && next >= 0) return { pair, p: 0 };
  if (next > 1 && right < last) return { pair: { left: right, right: right + 1 }, p: Math.min(1, next - 1) };
  return { pair, p: Math.max(0, Math.min(1, next)) };
}

function curve(p: number) {
  'worklet';
  return p * 0.34 + 0.66 * p * p * (3 - 2 * p);
}

export function printStyle(page: number, pair: Pair, phase: number, reduced: boolean) {
  'worklet';
  const front = active(pair, phase);
  const single = pair.left === pair.right || reduced;
  if (single || (page !== pair.left && page !== pair.right)) {
    return {
      opacity: Number(front === page),
      pointerEvents: front === page ? ('auto' as const) : ('none' as const),
      transform: [],
    };
  }
  const first = page === pair.left;
  if (pair.related) {
    return {
      opacity: first ? Number(phase < 1) : Number(phase > 0),
      pointerEvents: front === page ? ('auto' as const) : ('none' as const),
      transform: [],
    };
  }
  const pose = pairPose(first ? phase : 1 - phase, first ? -1 : 1);
  return {
    opacity: pose.opacity,
    pointerEvents: front === page ? ('auto' as const) : ('none' as const),
    transform: [
      { translateX: `${pose.x * 100}%` as `${number}%` },
      { translateY: `${pose.y * 100}%` as `${number}%` },
      { scale: Math.max(pose.scale, 0.001) },
    ],
  };
}

function Page({
  index,
  pair,
  phase,
  reduced,
  children,
}: {
  index: number;
  pair: SharedValue<Pair>;
  phase: SharedValue<number>;
  reduced: boolean;
  children: ReactElement;
}) {
  const style = useAnimatedStyle(() => printStyle(index, pair.get(), phase.get(), reduced));
  const reveal = useDerivedValue(() => {
    const p = pair.get();
    return !reduced && p.related && p.right === index ? phase.get() : 1;
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]}>
      {index === 0 ? children : <ExposureMask progress={reveal}>{children}</ExposureMask>}
    </Animated.View>
  );
}

/** One clock draws both prints, announces the foreground and commits the
 * landing. A late file may add a slot without replacing the gesture host or
 * the first photo and its accessibility focus. */
export function PrintStrip({ ref, initialPage, resultsKey, reduced, automatic, onPage, onDrag, children }: StripProps) {
  const last = children.length - 1;
  const pair = useSharedValue<Pair>({ left: initialPage, right: initialPage + 1 });
  const phase = useSharedValue(0);
  const width = useSharedValue(0);
  const grip = useSharedValue<{ pair: Pair; p: number; key: string } | null>(null);
  const controller = useMemo(() => {
    function settle(page: number, duration: number) {
      'worklet';
      const end = page === pair.get().left ? 0 : 1;
      const distance = Math.abs(phase.get() - end);
      if (reduced || !duration || distance === 0) {
        phase.set(end);
        scheduleOnRN(onPage, resultsKey, page, true);
        return;
      }
      phase.set(
        withTiming(end, { duration: duration * Math.sqrt(distance), easing: curve }, (complete) => {
          if (complete) scheduleOnRN(onPage, resultsKey, page, true);
        }),
      );
    }
    function go(page: number, duration: number, related = false) {
      'worklet';
      grip.set(null);
      cancelAnimation(phase);
      const start = turnTo(pair.get(), phase.get(), page);
      pair.set(start.p > 0 && start.p < 1 ? start.pair : { ...start.pair, related });
      phase.set(start.p);
      settle(page, duration);
    }
    return { settle, go };
  }, [pair, phase, reduced, resultsKey, onPage, grip]);
  useImperativeHandle(
    ref,
    () => ({
      setPage: (page, related = false) =>
        scheduleOnUI(controller.go, page, automatic ? (related ? 860 : 660) : 445, related),
      setPageWithoutAnimation: (page) => scheduleOnUI(controller.go, page, 0),
    }),
    [controller, automatic],
  );
  useAnimatedReaction(
    () => active(pair.get(), phase.get()),
    (next, previous) => {
      if (previous !== null && next !== previous) scheduleOnRN(onPage, resultsKey, next, false);
    },
  );
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(last > 0)
        .activeOffsetX([-9, 9])
        .failOffsetY([-12, 12])
        .maxPointers(1)
        .onStart(() => {
          if (!width.get()) return;
          cancelAnimation(phase);
          grip.set({ pair: pair.get(), p: phase.get(), key: resultsKey });
          scheduleOnRN(onDrag, resultsKey);
        })
        .onUpdate((event) => {
          const start = grip.get();
          if (!start || start.key !== resultsKey || !width.get()) return;
          const next = dragPair(start.pair, start.p, -event.translationX / width.get(), last);
          pair.set(next.pair);
          phase.set(next.p);
        })
        .onFinalize((event, finished) => {
          const start = grip.get();
          if (!start || start.key !== resultsKey) return;
          grip.set(null);
          const velocity = finished ? event.velocityX / Math.max(1, width.get()) : 0;
          const p = phase.get() - Math.max(-0.4, Math.min(0.4, velocity * 0.14));
          const page = Math.min(last, active(pair.get(), p));
          controller.settle(page, 315);
        }),
    [controller, grip, last, onDrag, pair, phase, resultsKey, width],
  );
  return (
    <GestureDetector gesture={pan}>
      <View
        testID="run-results-pager"
        style={{ flex: 1, overflow: 'hidden' }}
        onLayout={(event) => width.set(event.nativeEvent.layout.width)}
      >
        {children.map((child, index) => (
          <Page key={index} index={index} pair={pair} phase={phase} reduced={reduced}>
            {child}
          </Page>
        ))}
      </View>
    </GestureDetector>
  );
}
