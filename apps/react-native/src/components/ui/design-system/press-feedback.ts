import { useCallback, useMemo, useState } from 'react';
import { useMotionReduced } from './use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';

/**
 * The one press treatment, never a scale or a colour change: a solid
 * surface fades as a whole to `opacity.pressed` (`animate`); a transparent control, a tab, a stepper or a row shows
 * an `ink` wash under its glyph or text (`wash`, the wash layer's opacity), so the change shows around the finger
 * rather than only under it. Both appear in the frame the finger lands and return over `motion.fast`; sliding off
 * or a scroll taking over cancels them. Feed them to a TransitionView.
 *
 * Every value keeps its identity until it changes, so a re-render of a
 * pressable leaves its transition alone.
 */
export function usePressFeedback() {
  const [pressed, setPressed] = useState(false);
  // Pressed at least once: a wash layer mounts on the first press and stays for its fade out, so a page of
  // controls never pays for layers nobody touched.
  const [touched, setTouched] = useState(false);
  const reduced = useMotionReduced();
  const onPressIn = useCallback(() => {
    setPressed(true);
    setTouched(true);
  }, []);
  const onPressOut = useCallback(() => setPressed(false), []);
  const animate = useMemo(() => ({ opacity: pressed ? t.opacity.pressed : 1 }), [pressed]);
  const wash = useMemo(() => ({ opacity: pressed ? t.opacity.pressWash : 0 }), [pressed]);
  const transition = useMemo(
    () => ({ type: 'timing' as const, duration: pressed || reduced ? 0 : t.motion.fast }),
    [pressed, reduced],
  );
  return useMemo(
    () => ({ pressed, touched, onPressIn, onPressOut, animate, wash, transition }),
    [pressed, touched, onPressIn, onPressOut, animate, wash, transition],
  );
}
