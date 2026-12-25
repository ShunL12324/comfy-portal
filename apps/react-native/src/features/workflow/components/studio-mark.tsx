import { useEffect } from 'react';
import { useDesign } from '@/components/ui/design-system/primitives';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import Svg, { Path, Rect } from 'react-native-svg';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

/** A single entrance while opening a library. The first ready screen never waits for it. */
export function StudioMark({ opening = false }: { opening?: boolean }) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const time = useSharedValue(opening && !reduced ? 0 : 1);
  useEffect(() => {
    if (!opening || reduced) time.set(1);
    else time.set(withTiming(1, { duration: t.motion.spin, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
    return () => cancelAnimation(time);
  }, [time, opening, reduced]);
  const style = useAnimatedStyle(() => {
    const p = time.get();
    return {
      opacity: interpolate(p, [0, 0.6, 1], [0.34, 0.96, 1]),
      transform: [{ scale: interpolate(p, [0, 0.25, 0.6, 0.8, 1], [0.93, 1.014, 1.03, 1.003, 1]) }],
    };
  });
  return (
    <Animated.View style={style} accessible={false}>
      <Svg
        width={t.icon.studio}
        height={t.icon.studio}
        viewBox="0 0 36 36"
        fill="none"
        stroke={c.ink}
        strokeWidth={t.studio.markOutline}
        accessible={false}
      >
        <Rect x={3} y={7} width={20} height={22} rx={6} rotation={-12} origin="13,18" />
        <Rect x={12} y={6} width={20} height={24} rx={6} fill={c.paper} rotation={9} origin="22,18" />
        <Path
          d="M16 18h12M22 12v12"
          strokeWidth={t.studio.markPlus}
          strokeLinecap="round"
          rotation={9}
          origin="22,18"
        />
      </Svg>
    </Animated.View>
  );
}
