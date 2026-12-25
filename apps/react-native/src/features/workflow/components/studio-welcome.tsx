import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { GlassSurface } from '@/components/ui/design-system/glass';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Workflow } from '@/constants/icons';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { withOpacity } from '@/utils/color';
import dawn from '../../../../assets/illustrations/studio-dawn.webp';
import dusk from '../../../../assets/illustrations/studio-dusk.webp';
import { StudioHeader } from './studio-header';

function Print({ side, width }: { side: -1 | 1; width: number }) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const spread = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) spread.set(1);
    else
      spread.set(
        withDelay(
          side < 0 ? 0 : 110,
          withTiming(1, {
            duration: 790,
            easing: Easing.bezier(0.22, 0.715, 0.14, 1),
            reduceMotion: ReduceMotion.Never,
          }),
          ReduceMotion.Never,
        ),
      );
    return () => cancelAnimation(spread);
  }, [side, spread, reduced]);
  const position = useAnimatedStyle(() => {
    const p = spread.get();
    return {
      transform: [
        { translateX: side * width * 0.61 * p },
        { translateY: width * (0.15 * p - 0.1) },
        { rotate: side * 13 * p + 'deg' },
      ],
    };
  });
  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        {
          padding: t.layout.label,
          borderRadius: width * 0.11,
          backgroundColor: c.card,
          shadowColor: c.media,
          shadowOpacity: 0.16,
          shadowRadius: 11,
          shadowOffset: { width: 0, height: 9 },
          elevation: 3,
        },
        position,
      ]}
    >
      <Image
        accessible={false}
        source={side < 0 ? dawn : dusk}
        style={{ flex: 1, borderRadius: width * 0.095 }}
        contentFit="cover"
      />
    </Animated.View>
  );
}

/** Packaged prints from the approved artwork. They are decorative, never library or Gallery records. */
function FirstPrints({ width }: { width: number }) {
  const c = useDesign();
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={{ width, height: width * 1.25 }}
    >
      <Print width={width} side={-1} />
      <Print width={width} side={1} />
      <View
        style={{
          ...StyleSheet.absoluteFill,
          elevation: 4,
          transform: [{ translateY: -width * 0.1 }, { scale: 0.94 }],
        }}
      >
        <GlassSurface style={{ flex: 1, borderRadius: width * 0.11, overflow: 'hidden' }}>
          <LinearGradient
            colors={[withOpacity(c.card, 0.9), c.card, withOpacity(c.card, 0.78)]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0.95 }}
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
          >
            {[true, false].map((top) =>
              [true, false].map((left) => (
                <View
                  key={String(top) + left}
                  style={{
                    position: 'absolute',
                    width: 10,
                    height: 10,
                    borderColor: c.line,
                    ...(top ? { top: 10, borderTopWidth: 1 } : { bottom: 10, borderBottomWidth: 1 }),
                    ...(left ? { left: 10, borderLeftWidth: 1 } : { right: 10, borderRightWidth: 1 }),
                  }}
                />
              )),
            )}
            <Workflow size={t.icon.display} strokeWidth={iconStroke(t.icon.display)} color={c.ink} />
          </LinearGradient>
        </GlassSurface>
      </View>
    </View>
  );
}

export function StudioWelcome({ onAdd }: { onAdd: () => void }) {
  const c = useDesign();
  const gutter = usePageGutter();
  const { top, bottom } = useContentInsets();
  const { left, right } = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const router = useRouter();
  const hasWorks = useMediaStore((s) => s.assets.length > 0);
  const short = height < 500;
  const artWidth = Math.min(170, Math.max(89, Math.min((width - left - right) * 0.325, height * 0.156)));
  return (
    <View style={{ flex: 1, backgroundColor: c.paper, paddingTop: top, paddingLeft: left, paddingRight: right }}>
      <StudioHeader gallery={hasWorks} />
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: gutter,
          paddingTop: t.layout.section,
          paddingBottom: short ? t.layout.section : t.layout.section * 2,
        }}
      >
        {!short && <FirstPrints width={artWidth} />}
        <Copy
          accessibilityRole="header"
          size={width < 365 ? 'title' : 'display'}
          style={{
            fontFamily: t.font.semibold,
            textAlign: 'center',
            marginTop: short ? 0 : Math.min(2 * t.height.touch, Math.max(t.height.touch, height * 0.084)),
          }}
        >
          Create with ComfyUI
        </Copy>
        <Copy muted style={{ textAlign: 'center', maxWidth: 270, marginTop: t.layout.field }}>
          Start with a server on your network or a remote machine.
        </Copy>
      </ScrollView>
      <View
        style={{
          paddingHorizontal: gutter,
          paddingBottom: bottom,
          gap: t.layout.related,
          alignSelf: 'center',
          width: '100%',
          maxWidth: 510,
        }}
      >
        <Action kind="primary" fill testID="servers-add" onPress={onAdd}>
          Add connection
        </Action>
        <Action kind="text" onPress={() => router.push('/settings/guide')}>
          Connection guide
        </Action>
      </View>
    </View>
  );
}
