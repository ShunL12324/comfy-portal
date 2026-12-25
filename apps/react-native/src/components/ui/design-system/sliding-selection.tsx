import type { ReactNode } from 'react';
import { designTokens as t } from '@/constants/design-tokens';
import { useDesign } from './design-context';
import { TransitionView } from './transition-view';
import { useMotionReduced } from './use-motion-reduced';

/**
 * The thumb is a moving clip. Equal and opposite translations leave its selected
 * labels at the exact positions of their real, interactive counterparts throughout a slide.
 * Retarget both in place on another tap. Switching Reduce Motion ends any in-flight slide.
 */
export function SlidingSelection({
  x,
  width,
  inset = t.layout.label,
  children,
  strong = false,
}: {
  x: number;
  width: number;
  inset?: number;
  children: ReactNode;
  strong?: boolean;
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const transition = { duration: reduced ? 0 : t.motion.select, easing: 'enter' as const };
  return (
    <TransitionView
      key={reduced ? 'still' : 'slide'}
      testID="selection-thumb"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
      animate={{ translateX: x, width }}
      transition={transition}
      style={{
        position: 'absolute',
        left: 0,
        top: inset,
        bottom: inset,
        overflow: 'hidden',
        backgroundColor: strong ? c.solid : c.choice,
        borderRadius: strong ? t.radius.pill : t.radius.choiceThumb,
      }}
    >
      <TransitionView
        testID="selection-labels"
        pointerEvents="none"
        animate={{ translateX: -x }}
        transition={transition}
        style={{ position: 'absolute', inset: 0 }}
      >
        {children}
      </TransitionView>
    </TransitionView>
  );
}
