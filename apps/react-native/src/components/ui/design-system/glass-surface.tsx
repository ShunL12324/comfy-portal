import {
  blurMaterial,
  floatingSurfaceKind,
  surfaceFinish,
  webBackdrop,
} from '@/components/ui/design-system/surface-kind';
import { designColors, designTokens as t, type DesignMode } from '@/constants/design-tokens';
import { useMotionReduced } from './use-motion-reduced';
import { useReduceTransparency } from '@/hooks/use-reduce-transparency';
import { useResolvedTheme } from '@/store/theme';
import { withOpacity } from '@/utils/color';
import { BlurView } from 'expo-blur';
import { GlassContainer, GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

/**
 * The surface of the controls that float over content: the bar's round buttons and title, the composer,
 * the live bar, toasts. iOS 26 draws Liquid Glass; older iOS and web a frosted blur of the same shape;
 * Android keeps the flat look (see `surface-kind.ts`).
 *
 * This module holds the parts that need nothing from the design primitives, so
 * `Action` can draw itself on glass; `glass.tsx` builds the buttons on top.
 */
export const glassAvailable = Platform.OS === 'ios' && isLiquidGlassAvailable();
export const surfaceKind = floatingSurfaceKind(Platform.OS, glassAvailable);
/** Glass or its blur: the floating layout (round buttons, capsules, the floating live bar) applies. */
export const floatingSurfaces = surfaceKind !== 'flat';

const SchemeContext = createContext<DesignMode | null>(null);
/** Pins glass under it to one scheme, e.g. dark over always-black media. */
export const GlassSchemeProvider = SchemeContext.Provider;
export function useGlassScheme(): DesignMode {
  const pinned = useContext(SchemeContext);
  const theme = useResolvedTheme();
  return pinned ?? theme;
}

/**
 * A glass shape around its content. `style` sets the shape (its corner
 * radius is the glass's); `fallback` is what it looks like without a floating
 * surface (Android). Glass follows the app's own theme, unless a
 * `GlassSchemeProvider` or `colorScheme` pins it.
 *
 * `visible` shows and hides the glass itself (animated through the glass
 * style, never opacity: glass under an opacity animation stops rendering, see
 * expo#51575 and #50097). The content stays; the caller fades only that. The
 * blur follows the same rule: a visual effect view (or a CSS backdrop) under a
 * fading parent stops blurring, so it fades itself.
 */
export function GlassSurface({
  style,
  fallback,
  interactive = false,
  glass = true,
  visible = true,
  colorScheme,
  tintColor,
  testID,
  children,
}: {
  style?: StyleProp<ViewStyle>;
  fallback?: StyleProp<ViewStyle>;
  interactive?: boolean;
  /** False keeps the fallback even where glass is available (the surface isn't floating there). */
  glass?: boolean;
  visible?: boolean;
  colorScheme?: DesignMode;
  /** Tints the glass; keeps a surface's own colour over busy or dimmed content. */
  tintColor?: string;
  testID?: string;
  children?: ReactNode;
}) {
  const inherited = useGlassScheme();
  const reduceTransparency = useReduceTransparency();
  const reduced = useMotionReduced();
  // Animated only once `visible` has changed: on mount the glass is simply there.
  const [initial] = useState(visible);
  const [toggled, setToggled] = useState(false);
  if (visible !== initial && !toggled) setToggled(true);
  const finish = glass ? surfaceFinish(surfaceKind, reduceTransparency) : 'flat';
  if (finish === 'flat')
    return (
      <View testID={testID} style={[style, fallback]}>
        {children}
      </View>
    );
  if (finish !== 'glass')
    return (
      <View testID={testID} style={style}>
        <Frost
          solid={finish === 'solid'}
          mode={colorScheme ?? inherited}
          visible={visible}
          tintColor={tintColor}
          borderRadius={StyleSheet.flatten(style)?.borderRadius}
        />
        {children}
      </View>
    );
  const effect = visible ? 'regular' : 'none';
  return (
    <GlassView
      testID={testID}
      glassEffectStyle={
        toggled && !reduced
          ? { style: effect, animate: true, animationDuration: (visible ? t.motion.enter : t.motion.exit) / 1000 }
          : effect
      }
      isInteractive={interactive}
      colorScheme={colorScheme ?? inherited}
      tintColor={tintColor}
      style={style}
    >
      {children}
    </GlassView>
  );
}

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);
// React Native's style types lack the backdrop; react-native-web writes it (and its -webkit- prefix) to CSS.
const webFrost = { backdropFilter: webBackdrop } as ViewStyle;

/**
 * The frost behind a surface's content, edged by a `line` hairline. iOS blurs with the system's bar
 * material; web through CSS, tinted with `overlay`; `solid` (Reduce Transparency) is opaque `overlay`.
 * It hides through the material's intensity on iOS and the layer's own opacity on web, never a parent's.
 */
function Frost({
  solid,
  mode,
  visible,
  tintColor,
  borderRadius,
}: {
  solid: boolean;
  mode: DesignMode;
  visible: boolean;
  tintColor?: string;
  borderRadius?: ViewStyle['borderRadius'];
}) {
  const c = designColors[mode];
  const [initial] = useState(visible ? 1 : 0);
  const shown = useSharedValue(initial);
  const reduced = useMotionReduced();
  useEffect(() => {
    const target = visible ? 1 : 0;
    shown.value = reduced
      ? target
      : withTiming(target, { duration: visible ? t.motion.enter : t.motion.exit, reduceMotion: ReduceMotion.Never });
  }, [visible, shown, reduced]);
  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  const intensity = useAnimatedProps(() => ({ intensity: shown.value * 100 }));
  const material = Platform.OS === 'ios' && !solid;
  // The blur ignores a corner radius of its own; a clipping parent rounds it.
  const shape: ViewStyle = { borderRadius, overflow: 'hidden' };
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, shape]}>
      {material && (
        // The prop is only the first frame's (it never changes, so a render can't undo the animation).
        <AnimatedBlurView
          tint={blurMaterial(mode)}
          intensity={initial * 100}
          animatedProps={intensity}
          style={StyleSheet.absoluteFill}
        />
      )}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          shape,
          {
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: c.line,
            backgroundColor: solid ? c.overlay : material ? tintColor : withOpacity(c.overlay, t.opacity.frost),
          },
          !solid && !material && webFrost,
          fade,
        ]}
      >
        {tintColor && !material && <View style={[StyleSheet.absoluteFill, { backgroundColor: tintColor }]} />}
      </Animated.View>
    </View>
  );
}

/**
 * Neighbouring glass shapes: glass cannot sample glass, so shapes that sit
 * together share one container, which also lets them merge as they meet. A
 * plain view elsewhere.
 */
export function GlassGroup({ style, children }: { style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const solid = useReduceTransparency();
  if (!glassAvailable || solid) return <View style={style}>{children}</View>;
  return (
    <GlassContainer spacing={t.layout.related} style={style}>
      {children}
    </GlassContainer>
  );
}
