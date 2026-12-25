import { useMotionReduced } from '@/components/ui/design-system/interaction-motion';
import { designTokens as t } from '@/constants/design-tokens';
import type { Rect } from '@/features/gallery/components/media-viewer/transition-geometry';
import { usePrintRelay } from '@/features/workflow/components/print-relay';
import { useLayoutEffect, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

const end = 460;

export function entranceTiming(from: Rect | undefined, height: number, compact: boolean) {
  // A lower card travels through the label column. A search thumbnail
  // already in the left margin does not need to clear that space.
  const distant = from && from.y > height / 3;
  const duration = distant ? 375 : 300;
  const across = compact && from && from.x + from.width > t.layout.gutter + t.print.mini + 12;
  const labels = across ? Math.round(duration * 0.67) : 60;
  return {
    labels,
    rows: compact && from ? Math.max(labels, Math.round(duration * (distant ? 0.68 : 0.5))) : 100,
    footer: from && from.y + from.height > height - 130 ? 65 : 0,
  };
}

function reveal(ms: number, delay: number, duration: number) {
  'worklet';
  if (ms <= delay) return 0;
  if (ms >= delay + duration) return 1;
  return Easing.bezierFn(0.19, 0.82, 0.22, 1)((ms - delay) / duration);
}

/** One clock per editor mount, independent of image loading. Editing, a
 * second output and returning from a panel must not replay the entrance. */
export function useRunEntrance(plate: string | undefined, compact: boolean) {
  const relay = usePrintRelay();
  const { height } = useWindowDimensions();
  const reduced = useMotionReduced();
  const [timing] = useState(() => entranceTiming(plate && relay ? relay.entrance(plate) : undefined, height, compact));
  const enabled = !!plate && !reduced;
  const ms = useSharedValue(enabled ? 0 : end);
  useLayoutEffect(() => {
    ms.set(enabled ? withTiming(end, { duration: end, easing: Easing.linear }) : end);
  }, [ms, enabled]);

  const titleStart = t.opacity.workflowTitleStart;
  const printStart = t.opacity.workflowPrintStart;
  const top = useAnimatedStyle(() => ({ opacity: titleStart + (1 - titleStart) * reveal(ms.get(), 0, 155) }));
  const print = useAnimatedStyle(() => ({ opacity: printStart + (1 - printStart) * reveal(ms.get(), 0, 160) }));
  const footer = useAnimatedStyle(() => {
    const opacity = reveal(ms.get(), timing.footer, 170);
    return { opacity, pointerEvents: opacity >= 0.5 ? 'box-none' : 'none' };
  });
  const labels = useAnimatedStyle(() => {
    const opacity = reveal(ms.get(), timing.labels, 155);
    return { opacity, pointerEvents: opacity >= 0.5 ? 'auto' : 'none' };
  });
  const rows = useAnimatedStyle(() => {
    const opacity = reveal(ms.get(), timing.rows, 205);
    return { opacity, transform: [{ translateY: 9 * (1 - opacity) }], pointerEvents: opacity >= 0.5 ? 'auto' : 'none' };
  });

  return { top, print, labels, rows, footer };
}

export type RunEntrance = ReturnType<typeof useRunEntrance>;
