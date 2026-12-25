import { useEffect, useRef, useState } from 'react';
import { Animated, Easing as NativeEasing, Platform, type EasingFunction } from 'react-native';
import { useIsFocused } from 'expo-router/react-navigation';
import { useMotionReduced } from './use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';

/** Whether a decoration may move: `enabled`, on a focused screen, in the foreground and without Reduce Motion. */
export function useDecorativeActive(enabled = true) {
  const focused = useIsFocused();
  const reduced = useMotionReduced();
  return enabled && focused && !reduced;
}

// The web has no native driver; there the loop steps in JS.
const NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * A 0–1 phase looping once per `duration` on React Native's native animation
 * driver while `running`, and at 0 otherwise. The loop runs on the UI thread
 * and sets opacity or transform on the view directly: no JS per frame and no
 * shadow tree commit or layout, wherever the view sits. Only for decorations:
 * React's tree keeps the rest value, so nothing may measure or press the
 * moving view. `easing` shapes each loop (the native driver samples it into
 * frames, so it may go out and back).
 *
 * Keep the animated view mounted while the component is: a view that goes
 * away lets go of the value, and resetting it then would leave a native node
 * behind. Mount a child that owns its own loop instead (ShimmerText's band).
 */
export function useNativeLoop(
  running: boolean,
  duration: number,
  easing: EasingFunction = NativeEasing.linear,
): Animated.Value {
  // Made once and never replaced (react-native-web does not export useAnimatedValue); state, not a ref,
  // so render can read it.
  const [phase] = useState(() => new Animated.Value(0));
  const mounted = useRef(false);
  // Declared before the loop, so on unmount it is cleaned up first.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!running) return;
    // A loop restarts from where it began, so begin at 0.
    phase.setValue(0);
    const loop = Animated.loop(
      Animated.timing(phase, { toValue: 1, duration, easing, useNativeDriver: NATIVE_DRIVER, isInteraction: false }),
    );
    loop.start();
    return () => {
      loop.stop();
      // Paused, the view holds the rest frame; unmounted, there is no view left to hold it.
      if (mounted.current) phase.setValue(0);
    };
  }, [running, duration, easing, phase]);
  return phase;
}

/**
 * `useNativeLoop` for decorative state indicators (the live dot): it rests at
 * 0 under Reduce Motion, off screen, while the app is in the background and
 * while `enabled` is false.
 */
export function useDecorativeLoop(
  duration: number = t.motion.breathe,
  enabled = true,
  easing?: EasingFunction,
): Animated.Value {
  return useNativeLoop(useDecorativeActive(enabled), duration, easing);
}
