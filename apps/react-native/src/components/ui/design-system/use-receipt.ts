import { useCallback, useEffect, useRef, useState } from 'react';
import { designTokens as t } from '@/constants/design-tokens';

/**
 * An in-place receipt ("Copied" on the control that copied, "Connected" on the
 * button that tested): `show(value)` puts the verdict where the finger was for `motion.feedbackHold`, then the
 * control returns to rest. A second success restarts the hold; leaving the screen clears the timer. The verdict
 * is state, not an animation: the control is usable again at once.
 */
export function useReceipt<T = true>(hold: number = t.motion.feedbackHold) {
  const [receipt, setReceipt] = useState<T>();
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clear = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setReceipt(undefined);
  }, []);
  const show = useCallback(
    (value: T) => {
      clearTimeout(timer.current);
      setReceipt(() => value);
      timer.current = setTimeout(() => {
        timer.current = undefined;
        setReceipt(undefined);
      }, hold);
    },
    [hold],
  );
  useEffect(() => () => clearTimeout(timer.current), []);
  return { receipt, show, clear };
}
