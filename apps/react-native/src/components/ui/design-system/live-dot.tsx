import { Box } from '@/components/ui/box';
import { useDecorativeLoop } from '@/components/ui/design-system/decorative-motion';
import { breath } from '@/components/ui/design-system/decorative-pulse';
import { useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { useMemo } from 'react';
import { Animated } from 'react-native';

/**
 * The agent is working: a signal-coloured dot breathing on the same slow cycle
 * as a busy status. It only ever marks agent activity (a running command, the
 * conversation with a turn in flight, the live bar). Still under Reduce Motion,
 * off screen, in the background and while `paused` (hidden behind the page).
 * The breath runs on the native driver, so a dot in the transcript costs no
 * shadow tree commits.
 */
export function LiveDot({ size = 7, paused = false }: { size?: number; paused?: boolean }) {
  const c = useDesign();
  // Out and back once a cycle: full, dimmed, full.
  const phase = useDecorativeLoop(t.motion.breathe, !paused, breath);
  const opacity = useMemo(
    () => phase.interpolate({ inputRange: [0, 1], outputRange: [1, t.opacity.disabled] }),
    [phase],
  );
  return (
    <Animated.View style={{ opacity }}>
      <Box style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.signal }} />
    </Animated.View>
  );
}
