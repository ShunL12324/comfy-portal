import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo, useState } from 'react';
import { Animated, StyleSheet, View, type StyleProp, type TextStyle } from 'react-native';
import { useDecorativeActive, useNativeLoop } from '@/components/ui/design-system/decorative-motion';

const SWEEP_MS = 1600;

/**
 * One line of muted text with a highlight sweeping across it while `active`:
 * "working on it" without a spinner. Static muted text when inactive or when
 * the system asks for reduced motion. Off screen and in the background it is
 * the static line too, so a hidden page's line costs nothing, and the sweep
 * runs on the native driver, so a line in the transcript costs no shadow tree
 * commits.
 */
export function ShimmerText({ text, active, style }: { text: string; active: boolean; style?: StyleProp<TextStyle> }) {
  const c = useDesign();
  const [width, setWidth] = useState(0);
  const animate = useDecorativeActive(active && width > 0);

  // Keep the line in place for layout and accessibility. The optional mask is purely visual.
  return (
    <View style={{ minWidth: 0, flexShrink: 1 }}>
      <Copy
        size="label"
        muted
        numberOfLines={1}
        style={style}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      >
        {text}
      </Copy>
      {animate && (
        <MaskedView
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          aria-hidden
          style={StyleSheet.absoluteFill}
          maskElement={
            <Copy size="label" numberOfLines={1} style={style}>
              {text}
            </Copy>
          }
        >
          <View style={{ flex: 1, backgroundColor: c.muted }}>
            <SweepBand width={width} />
          </View>
        </MaskedView>
      )}
    </View>
  );
}

/** The highlight, mounted only while it sweeps, so its loop starts and ends with it. */
function SweepBand({ width }: { width: number }) {
  const c = useDesign();
  const sweep = useNativeLoop(true, SWEEP_MS);
  // The band starts fully left of the text and leaves fully right of it.
  const translateX = useMemo(
    () => sweep.interpolate({ inputRange: [0, 1], outputRange: [-width, width] }),
    [sweep, width],
  );
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { width, transform: [{ translateX }] }]}>
      <LinearGradient
        colors={[c.muted, c.ink, c.muted]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={{ flex: 1 }}
      />
    </Animated.View>
  );
}
