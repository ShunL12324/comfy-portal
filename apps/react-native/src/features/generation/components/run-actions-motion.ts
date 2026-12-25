import { useLayoutEffect, useRef } from 'react';
import {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

// A signed opacity has exactly one owner, including when the transition
// reverses in the middle of a press. -1 = editing, +1 = looking at a result.
export function actionPose(value: number, result: boolean) {
  'worklet';
  const side = result ? 1 : -1;
  const opacity = Math.max(0, value * side);
  return { opacity, transform: [{ translateY: side * 13 * (1 - opacity) }] };
}

export function useActionSwitch(results: boolean, first: boolean, primary: boolean, reduced: boolean) {
  const target = results ? 1 : -1;
  const phase = useSharedValue(target);
  const previous = useRef({ target, reduced });
  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { target, reduced };
    if (last.target === target && last.reduced === reduced) return;
    if (reduced || target === last.target) {
      phase.set(target);
      return;
    }
    cancelAnimation(phase);
    const current = phase.get();
    if (current === target) return;
    const enter = withTiming(target, { duration: 177, easing: Easing.bezier(0.14, 0.62, 0.18, 1) });
    if (current * target >= 0) {
      phase.set(enter);
      return;
    }
    const depart = withSequence(
      withTiming(current * 0.38, { duration: 126, easing: Easing.bezier(0.42, 0, 1, 1) }),
      withTiming(0, { duration: 13, easing: Easing.linear }),
      withDelay(3, enter),
    );
    const receiving = first && results;
    const delay = (receiving ? 74 : 16) + (primary ? 35 : 0) + (primary && receiving ? 103 : 0);
    phase.set(withDelay(delay, depart));
  }, [target, reduced, phase, first, results, primary]);
  const createStyle = useAnimatedStyle(() => actionPose(phase.get(), false));
  const resultStyle = useAnimatedStyle(() => actionPose(phase.get(), true));
  // Same clock as the two painted copies. Check on contact and release.
  return { createStyle, resultStyle, ready: () => reduced || phase.get() * target >= 0.9 };
}
