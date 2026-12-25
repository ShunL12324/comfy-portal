import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type Ref } from 'react';
import { type FlatList, type FlatListProps, type ScrollViewProps, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  ReduceMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useIsFocused } from 'expo-router/react-navigation';
import { useMotionReduced } from './use-motion-reduced';
import { PortraitRefreshArt } from './portrait-refresh-art';
import { nextRefreshArtwork } from './refresh-artwork-cycle';
import { fillViewport } from './scroll-fill';
import type { rowTransitions } from './motion';

const THRESHOLD = 60;
const REST = 48;
const RETURN_MS = 300;
const COMPLETION_HOLD_MS = 160;
const CYCLE_MS = 1100;
const RESOLVE_MS = 300;
const MIN_PENDING_MS = 100;
type Pull = {
  animate: boolean;
  timer?: ReturnType<typeof setTimeout>;
};
type RefreshProps = {
  onRefresh?: () => void | Promise<unknown>;
  refreshing?: boolean;
  /** Where the content starts under a floating bar (`FloatingBarPage`): the refresh art appears just below it. */
  topInset?: number;
};
function RefreshSurface({
  onRefresh,
  refreshing = false,
  topInset = 0,
  children,
}: RefreshProps & {
  children: (onScroll: ReturnType<typeof useAnimatedScrollHandler>) => ReactElement;
}) {
  const [artworkIndex, setArtworkIndex] = useState(0);
  const focused = useIsFocused();
  const reduced = useMotionReduced();
  const pull = useSharedValue(0);
  const scrollY = useSharedValue(0);
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const busy = useSharedValue(false);
  const phase = useSharedValue(0);
  const resolved = useSharedValue(0);
  const gesture = useRef<Pull | null>(null);
  const latest = useRef({ focused, reduced, onRefresh });
  const chooseArtwork = useCallback(() => {
    // A queued cycle callback must not replace the final picture during the hold or after blur.
    if (latest.current.focused && gesture.current?.timer === undefined) setArtworkIndex(nextRefreshArtwork());
  }, []);
  const reset = useCallback(() => {
    if (gesture.current?.timer !== undefined) clearTimeout(gesture.current.timer);
    gesture.current = null;
    cancelAnimation(phase);
    cancelAnimation(resolved);
    pull.set(0);
    busy.set(false);
  }, [busy, phase, pull, resolved]);

  const begin = useCallback(
    (still: boolean) => {
      busy.set(true);
      phase.set(0);
      resolved.set(still ? 1 : 0);
      pull.set(still ? REST : withTiming(REST, { duration: 200, reduceMotion: ReduceMotion.Never }));
      if (still) return;
      phase.set(
        withRepeat(
          withTiming(1, { duration: CYCLE_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never }, (finished) => {
            if (finished) runOnJS(chooseArtwork)();
          }),
          -1,
          false,
          undefined,
          ReduceMotion.Never,
        ),
      );
    },
    [busy, phase, pull, resolved, chooseArtwork],
  );

  const release = useCallback(async () => {
    const current = latest.current;
    if (gesture.current) return;
    if (!current.focused || !current.onRefresh) {
      reset();
      return;
    }
    const session: Pull = { animate: !current.reduced };
    gesture.current = session;
    const started = Date.now();
    begin(current.reduced);
    try {
      await current.onRefresh();
    } catch {
      // The page owns the error and any retry UI. Do not reject across runOnJS or play a completion.
      if (gesture.current === session) reset();
      return;
    }
    if (gesture.current !== session) return;
    if (!session.animate) {
      reset();
      return;
    }
    // Only presentation waits. A request can publish data immediately, and interruption clears
    // whichever one of the minimum, completion or return timers is currently active.
    const finish = () => {
      cancelAnimation(phase);
      resolved.set(
        withTiming(1, {
          duration: RESOLVE_MS,
          easing: Easing.inOut(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      session.timer = setTimeout(() => {
        pull.set(
          withTiming(0, {
            duration: RETURN_MS,
            easing: Easing.bezier(0.22, 0.61, 0.36, 1),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        session.timer = setTimeout(reset, RETURN_MS);
      }, RESOLVE_MS + COMPLETION_HOLD_MS);
    };
    const remaining = MIN_PENDING_MS - (Date.now() - started);
    if (remaining > 0) session.timer = setTimeout(finish, remaining);
    else finish();
  }, [begin, phase, pull, reset, resolved]);

  useLayoutEffect(() => {
    latest.current = { focused, reduced, onRefresh };
  }, [focused, reduced, onRefresh]);
  useLayoutEffect(
    () => () => {
      latest.current.focused = false;
      reset();
    },
    [reset],
  );

  useLayoutEffect(() => {
    // A pull owns its own pending/resolve/exit sequence. Mirroring the request in the
    // refreshing prop must neither run a second cycle nor cut the existing one short.
    const session = gesture.current;
    if (session) {
      if (!focused || reduced) {
        session.animate = false;
        if (session.timer !== undefined) reset();
        else {
          // Keep the request locked until it settles, even if the user comes straight back.
          phase.set(0);
          resolved.set(1);
          pull.set(focused ? REST : 0);
        }
      }
      return;
    }
    if (!focused) {
      reset();
      return;
    }
    if (refreshing) {
      const frame = requestAnimationFrame(chooseArtwork);
      begin(reduced);
      return () => cancelAnimationFrame(frame);
    }
    busy.set(false);
    cancelAnimation(phase);
    pull.set(reduced ? 0 : withTiming(0, { duration: 220, reduceMotion: ReduceMotion.Never }));
  }, [focused, refreshing, reduced, pull, busy, phase, resolved, chooseArtwork, begin, reset]);
  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.set(event.contentOffset.y);
    },
  });
  // Kept while only this surface's own state changes (focus, the artwork): the scroll view and the page's
  // content then skip the re-render that every focus and blur makes here.
  const content = useMemo(() => children(onScroll), [children, onScroll]);
  const native = Gesture.Native();
  const pan = Gesture.Pan()
    .enabled(focused && !!onRefresh)
    .manualActivation(true)
    .onTouchesDown((event) => {
      const touch = event.allTouches[0];
      if (touch) {
        if (!busy.get()) resolved.set(0);
        startX.set(touch.absoluteX);
        startY.set(touch.absoluteY);
      }
    })
    .onTouchesMove((event, manager) => {
      const touch = event.allTouches[0];
      if (!touch) return;
      const dx = touch.absoluteX - startX.get();
      const dy = touch.absoluteY - startY.get();
      if (busy.get() || scrollY.get() > 0.5 || dy < -6 || (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)))
        manager.fail();
      else if (dy > 8) manager.activate();
    })
    // Gesture Handler invokes this outside render, after a drag is activated.
    // eslint-disable-next-line react-hooks/refs
    .onStart(() => {
      runOnJS(chooseArtwork)();
    })
    .onUpdate((event) => {
      if (!busy.get()) pull.set(110 * (1 - Math.exp(-Math.max(0, event.translationY) / 180)));
    })
    // The gesture callback invokes release only after touch-up, never during render.
    // eslint-disable-next-line react-hooks/refs
    .onEnd((_event, success) => {
      if (!success || busy.get() || pull.get() < THRESHOLD) return;
      busy.set(true);
      runOnJS(release)();
    })
    .onFinalize(() => {
      if (!busy.get()) pull.set(reduced ? 0 : withTiming(0, { duration: 180, reduceMotion: ReduceMotion.Never }));
    });
  const contentStyle = useAnimatedStyle(() => ({ transform: [{ translateY: pull.get() }] }));
  const indicatorStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, pull.get() / 20),
    transform: [{ translateY: Math.max(0, pull.get() / 2 - 16) }],
  }));
  return (
    <View style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', top: topInset, left: 0, right: 0, alignItems: 'center' }}
      >
        <Animated.View testID="refresh-indicator" style={[{ width: 32, height: 32 }, indicatorStyle]}>
          <PortraitRefreshArt phase={phase} resolved={resolved} artworkIndex={artworkIndex} />
        </Animated.View>
      </View>
      <Animated.View testID="refresh-content" style={[{ flex: 1, minHeight: 0 }, contentStyle]}>
        <GestureDetector gesture={Gesture.Simultaneous(native, pan)}>{content}</GestureDetector>
      </Animated.View>
    </View>
  );
}
// Both fill the viewport (see `fillViewport`), so a drag that starts under short
// content reaches the native scroll view the same way a drag on the content does.
export function RefreshScrollView({
  onRefresh,
  refreshing,
  topInset,
  contentContainerStyle,
  ...props
}: Omit<ScrollViewProps, 'onScroll' | 'refreshControl'> & RefreshProps) {
  return (
    <RefreshSurface onRefresh={onRefresh} refreshing={refreshing} topInset={topInset}>
      {(onScroll) => (
        <Animated.ScrollView
          {...props}
          contentContainerStyle={fillViewport(contentContainerStyle)}
          bounces={false}
          overScrollMode="never"
          onScroll={onScroll}
          scrollEventThrottle={16}
        />
      )}
    </RefreshSurface>
  );
}
/** Rows' layout transition (`useRowTransitions().layout`): Reanimated's, so the list is an `Animated.FlatList`. */
type ItemLayout = { itemLayoutAnimation?: ReturnType<typeof rowTransitions>['layout'] };
export function RefreshFlatList<T>({
  listRef,
  onRefresh,
  refreshing,
  topInset,
  contentContainerStyle,
  ...props
}: Omit<FlatListProps<T>, 'onScroll' | 'refreshControl' | 'onRefresh' | 'CellRendererComponent'> &
  RefreshProps &
  ItemLayout & { listRef?: Ref<FlatList<T>> }) {
  return (
    <RefreshSurface onRefresh={onRefresh} refreshing={refreshing} topInset={topInset}>
      {(onScroll) => (
        <Animated.FlatList
          ref={listRef}
          {...props}
          contentContainerStyle={fillViewport(contentContainerStyle)}
          bounces={false}
          overScrollMode="never"
          onScroll={onScroll}
          scrollEventThrottle={16}
        />
      )}
    </RefreshSurface>
  );
}
