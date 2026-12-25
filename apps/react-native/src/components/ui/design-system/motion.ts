import { useMemo } from 'react';
import { Easing, FadeIn, FadeOut, LinearTransition, ReduceMotion, cubicBezier } from 'react-native-reanimated';
import { designTokens as t } from '@/constants/design-tokens';
import type { EasingName } from './motion-rules';
import { useMotionReduced } from './use-motion-reduced';

/**
 * The shared motion presets: a screen opts in by passing these to Reanimated
 * (`layout`, `entering`, `exiting`) or to `TransitionView`, never by spelling a duration or a curve. No springs,
 * bounce or overshoot; under Reduce Motion every preset is instant (undefined: Reanimated does no layout animation).
 */

/** The token curve for `withTiming` / layout animations (`Easing.bezier`). */
export function easing(name: EasingName) {
  const [x1, y1, x2, y2] = t.easing[name];
  return Easing.bezier(x1, y1, x2, y2);
}

/** The token curve for Reanimated's CSS transitions (`TransitionView`). */
export function cssEasing(name: EasingName) {
  const [x1, y1, x2, y2] = t.easing[name];
  return cubicBezier(x1, y1, x2, y2);
}

/** Row transitions for a list keyed by stable ids: neighbours refill over `base`, rows fade in and out over `fast`. */
export function rowTransitions(reduced: boolean) {
  if (reduced) return { layout: undefined, entering: undefined, exiting: undefined };
  // We have already checked the live system preference, including switching off a
  // reduced setting that was active at startup.
  return {
    layout: LinearTransition.duration(t.motion.base).easing(easing('enter')).reduceMotion(ReduceMotion.Never),
    ...fadeTransitions(reduced),
  };
}

/** `rowTransitions` for the current Reduce Motion setting. */
export function useRowTransitions() {
  const reduced = useMotionReduced();
  return useMemo(() => rowTransitions(reduced), [reduced]);
}

/** A block that appears and leaves in place (a Notice, an undo bar, a batch toolbar): opacity only, enter / exit. */
export function fadeTransitions(reduced: boolean, delay = 0) {
  if (reduced) return { entering: undefined, exiting: undefined };
  const entering = FadeIn.duration(t.motion.fast).easing(easing('enter')).reduceMotion(ReduceMotion.Never);
  return {
    entering: delay > 0 ? entering.delay(delay) : entering,
    exiting: FadeOut.duration(t.motion.fast).easing(easing('exit')).reduceMotion(ReduceMotion.Never),
  };
}
