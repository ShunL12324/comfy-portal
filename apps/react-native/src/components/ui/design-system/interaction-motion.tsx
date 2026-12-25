import { useLayoutEffect, useRef, type PropsWithChildren } from 'react';
import { I18nManager, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { designTokens as t } from '@/constants/design-tokens';
import type { GridMove } from './media-grid-motion';
import { easing } from './motion';
import { useDesign } from './primitives';
import { useMotionReduced } from './use-motion-reduced';

export { useMediaGridMotion, type GridMove } from './media-grid-motion';
export { useMotionReduced } from './use-motion-reduced';

type Container = { style?: StyleProp<ViewStyle>; testID?: string };
type Key = string | number | null;

// Only used after checking the live setting. Reanimated's default can still reflect
// a Reduce Motion setting that the user turned off after the app launched.
function animate(target: number, duration: number, curve: 'enter' | 'exit' | 'standard' = 'enter') {
  return withTiming(target, { duration, easing: easing(curve), reduceMotion: ReduceMotion.Never });
}

/**
 * Preserve the native press target, its accessibility state and the viewer's origin
 * outside this layer. Only its picture moves. A reused cell must never inherit the
 * previous picture's check or pending-delete appearance.
 */
export function SelectionMotion({
  selected,
  itemKey,
  removing = false,
  move,
  style,
  testID,
  children,
}: PropsWithChildren<Container & { selected: boolean; itemKey?: string; removing?: boolean; move?: GridMove }>) {
  const reduced = useMotionReduced();
  const target = selected ? (removing ? 2 : 1) : 0;
  const emphasis = useSharedValue(target);
  const remaining = useSharedValue(0);
  const previous = useRef({ itemKey, move, target });

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { itemKey, move, target };
    if (reduced || itemKey !== last.itemKey) emphasis.set(target);
    else if (target !== last.target) emphasis.set(animate(target, t.motion.fast, removing ? 'exit' : 'enter'));

    if (reduced || !move) remaining.set(0);
    else if (move !== last.move) {
      remaining.set(1);
      remaining.set(animate(0, t.motion.base, move.fade ? 'standard' : 'enter'));
    }
  }, [itemKey, move, target, removing, reduced, emphasis, remaining]);

  const visual = useAnimatedStyle(() => {
    const amount = emphasis.get();
    const deleting = Math.max(0, amount - 1);
    const distance = remaining.get();
    // When wrapping, the previous occupant first has to slide out of this cell. The
    // second half of the same transition reveals the replacement, with no extra timer.
    const presence = move?.fade ? Math.max(0, 1 - 2 * distance) : 1;
    return {
      opacity: (1 - deleting * (1 - t.opacity.inert)) * presence,
      transform: [
        { translateX: (move?.x ?? 0) * distance },
        { translateY: (move?.y ?? 0) * distance },
        { scale: 1 - 0.06 * Math.min(1, amount) - 0.12 * deleting },
      ],
    };
  });
  return (
    <Animated.View testID={testID} style={[style, visual]}>
      {children}
    </Animated.View>
  );
}

const fillFrame = { width: '100%', transformOrigin: I18nManager.isRTL ? 'right center' : 'left center' } as const;

function progressFraction(value: number) {
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

// Share one timing rule across Run and the image, audio and video upload overlays.
// The caller keeps its colours, dimensions, and task-specific controls.
export function useProgressFill(value: number, duration: number = t.motion.progress) {
  const reduced = useMotionReduced();
  const fraction = progressFraction(value);
  const progress = useSharedValue(fraction);
  const previous = useRef(fraction);
  useLayoutEffect(() => {
    const forward = !reduced && fraction > previous.current;
    previous.current = fraction;
    progress.set(forward ? animate(fraction, duration) : fraction);
  }, [duration, fraction, progress, reduced]);

  // Scale from the leading edge instead of laying out the track on every frame.
  const transform = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.get() }] }));
  return { fill: [fillFrame, transform] };
}

// UI-thread writes can lag a commit. Give each phase its own initial shared value
// while the accessible track and its press target stay mounted.
function ProgressFill({ value, color, duration }: { value: number; color: string; duration?: number }) {
  const { fill } = useProgressFill(value, duration);
  return <Animated.View style={[{ height: '100%', backgroundColor: color }, fill]} />;
}

/** Only forward progress within this phase eases. Phase changes and retries reset in place. */
export function ProgressTrack({
  value,
  phaseKey,
  duration,
  label,
  style,
  testID,
}: Container & {
  value: number;
  phaseKey?: Key;
  duration?: number;
  label: string;
}) {
  const c = useDesign();
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progressFraction(value) * 100)}
      style={[{ width: '100%', height: t.layout.label, backgroundColor: c.line, overflow: 'hidden' }, style]}
    >
      <ProgressFill key={phaseKey} value={value} color={c.ink} duration={duration} />
    </View>
  );
}

/** Keep this wrapper mounted with a null key during generation. Existing results, progress
 * ticks and returning to a tab never replay the arrival or remount the viewer inside it. */
export function ResultReveal({
  resultKey,
  children,
  style,
  testID,
}: PropsWithChildren<Container & { resultKey: Key }>) {
  const reduced = useMotionReduced();
  // A null key means waiting, not that the previous work has been forgotten.
  const lastResult = useRef(resultKey);
  const remaining = useSharedValue(0);
  useLayoutEffect(() => {
    const changed = lastResult.current !== resultKey;
    if (resultKey != null) lastResult.current = resultKey;
    if (reduced || resultKey == null) remaining.set(0);
    else if (changed) {
      remaining.set(1);
      remaining.set(animate(0, t.motion.enter));
    }
  }, [resultKey, reduced, remaining]);
  const visual = useAnimatedStyle(() => ({
    opacity: 1 - remaining.get() * (1 - t.opacity.disabled),
    transform: [{ translateY: remaining.get() * t.layout.related }],
  }));
  return (
    <Animated.View style={[style, visual]} testID={testID}>
      {children}
    </Animated.View>
  );
}
