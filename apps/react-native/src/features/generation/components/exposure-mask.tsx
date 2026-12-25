import { designColors } from '@/constants/design-tokens';
import MaskedView from '@react-native-masked-view/masked-view';
import type { ReactElement } from 'react';
import { Platform, StyleSheet } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

/** Outside iOS, move the clipping boundary and its contents by inverse distances. This
 * keeps the print anchored, including on a reversal or resize. Both transforms
 * come off completely at rest. A detached native mask can't track scroll views
 * reliably, so neither the pager nor presses are mounted under one. */
export function exposurePose(p: number, opening: boolean, content: boolean) {
  'worklet';
  if (p >= 1 || p <= 0) return { opacity: p >= 1 || content ? 1 : 0, borderRadius: 0, transform: [] };
  const k = opening ? p * 0.34 + 0.66 * p * p * (3 - 2 * p) : p;
  const edge = Math.max(0.035, Math.min(1, k * 1.22));
  const blend = Math.min(1, k * 1.68);
  const opacity = content ? 1 : blend * blend * (3 - 2 * blend);
  if (opening) {
    const curve = Math.min(1, (1 - edge) * 2);
    return { opacity, borderRadius: content ? 0 : curve * 325, transform: [{ scale: content ? 1 / edge : edge }] };
  }
  const shift = (1 - k) * (content ? 100 : -100);
  return { opacity, borderRadius: 0, transform: [{ translateY: `${shift}%` as `${number}%` }] };
}

function ClippedPrint({ children, progress, opening = false }: Props) {
  const mask = useAnimatedStyle(() => exposurePose(progress.get(), opening, false));
  const anchored = useAnimatedStyle(() => exposurePose(progress.get(), opening, true));
  return (
    <Animated.View pointerEvents="box-none" style={[{ flex: 1, overflow: 'hidden' }, mask]}>
      <Animated.View pointerEvents="box-none" style={[{ flex: 1 }, anchored]}>
        {children}
      </Animated.View>
    </Animated.View>
  );
}

// iOS can composite a static alpha gradient without touching the actual
// pixels in either photograph. Animate the boundary on the UI thread.
// The parked mask is fully opaque across the frame, including its corners.
type Props = {
  children: ReactElement;
  progress: SharedValue<number>;
  opening?: boolean;
};
const ink = designColors.light.media;
// A translated 2.7-frame window still covers both edges after moving
// 0.81 frame heights. The furthest corner must also be inside the opaque
// stop of the diagonal ramp when the incoming page comes to rest.
export function filmBoundary(p: number) {
  'worklet';
  return { distance: (p - 0.5) * 1.62, scale: 2.7 };
}
function Alpha({ progress, opening }: Omit<Props, 'children'>) {
  const reveal = useAnimatedStyle(() => {
    const p = progress.get();
    if (opening) {
      const k = p * 0.34 + 0.66 * p * p * (3 - 2 * p);
      return { transform: [{ scale: Math.max(0.001, 2.28 * Math.max(0, (k - 0.055) / 0.9)) }] };
    }
    const { distance, scale } = filmBoundary(p);
    return { transform: [{ translateY: `${distance * 100}%` as `${number}%` }, { scale }] };
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, reveal]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          {opening ? (
            <RadialGradient id="photo" cx="50%" cy="50%" rx="50%" ry="50%">
              <Stop offset={0.655} stopColor={ink} />
              <Stop offset={0.806} stopColor={ink} stopOpacity={0.6} />
              <Stop offset={1} stopColor={ink} stopOpacity={0} />
            </RadialGradient>
          ) : (
            <LinearGradient id="photo" x1="56%" y1="0%" x2="44%" y2="100%">
              <Stop offset={0.42} stopColor={ink} />
              <Stop offset={0.5} stopColor={ink} stopOpacity={0.5} />
              <Stop offset={0.58} stopColor={ink} stopOpacity={0} />
            </LinearGradient>
          )}
        </Defs>
        <Rect x="0" y="0" width="100" height="100" fill="url(#photo)" />
      </Svg>
    </Animated.View>
  );
}

export function ExposureMask({ children, progress, opening }: Props) {
  if (Platform.OS !== 'ios')
    return (
      <ClippedPrint progress={progress} opening={opening}>
        {children}
      </ClippedPrint>
    );
  return (
    <MaskedView
      pointerEvents="box-none"
      androidRenderingMode="software"
      style={styles.fill}
      maskElement={<Alpha progress={progress} opening={opening} />}
    >
      {children}
    </MaskedView>
  );
}
const styles = StyleSheet.create({ fill: { flex: 1 } });
