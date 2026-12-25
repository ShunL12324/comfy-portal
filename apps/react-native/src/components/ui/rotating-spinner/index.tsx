import { useNativeLoop } from '@/components/ui/design-system/decorative-motion';
import { View } from '@/components/ui/view';
import React, { useMemo } from 'react';
import { Animated, StyleSheet, View as NativeView, type ViewProps, type ColorValue } from 'react-native';
import { AnimatePresence, MotiView } from 'moti';
import { ReduceMotion } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';

type SpinnerSize = 'sm' | 'md' | 'lg' | number;
type SpinnerPreset = 'default' | 'subtle';

interface RotatingSpinnerProps extends ViewProps {
  color?: ColorValue;
  animating?: boolean;
  hidesWhenStopped?: boolean;
  preset?: SpinnerPreset;
  size?: SpinnerSize;
  duration?: number;
  thickness?: number;
  className?: string;
  trackClassName?: string;
  indicatorClassName?: string;
}

const SIZE_MAP: Record<'sm' | 'md' | 'lg', number> = {
  sm: 16,
  md: 22,
  lg: 30,
};

const PRESET_CONFIG: Record<
  SpinnerPreset,
  { duration: number; thickness: number; trackClassName: string; indicatorClassName: string }
> = {
  default: {
    duration: 1000,
    thickness: 1.5,
    trackClassName: 'border-outline-100',
    indicatorClassName: 'border-t-primary-500 border-r-primary-400',
  },
  subtle: {
    duration: 1000,
    thickness: 1.25,
    trackClassName: 'border-outline-100',
    indicatorClassName: 'border-t-primary-400 border-r-primary-300',
  },
};

function resolveSize(size: SpinnerSize): number {
  if (typeof size === 'number') {
    return size;
  }
  return SIZE_MAP[size];
}

export const RotatingSpinner = React.forwardRef<NativeView, RotatingSpinnerProps>(function RotatingSpinner(
  {
    preset = 'default',
    size = 'md',
    duration,
    thickness,
    className,
    trackClassName,
    indicatorClassName,
    color,
    animating = true,
    hidesWhenStopped = true,
    style,
    ...props
  },
  ref,
) {
  const resolvedSize = resolveSize(size);
  const presetConfig = PRESET_CONFIG[preset];
  const resolvedDuration = duration ?? presetConfig.duration;
  const resolvedThickness = thickness ?? presetConfig.thickness;
  const resolvedTrackClassName = trackClassName ?? presetConfig.trackClassName;
  const resolvedIndicatorClassName = indicatorClassName ?? presetConfig.indicatorClassName;
  const reduced = useMotionReduced();
  // On the native driver: a spinner in the agent's transcript turns without committing the transcript's
  // shadow tree every frame.
  const turn = useNativeLoop(animating && !reduced, resolvedDuration);
  const rotate = useMemo(() => turn.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }), [turn]);
  return (
    <NativeView
      ref={ref}
      className={className}
      style={style}
      accessibilityRole={animating ? 'progressbar' : undefined}
      accessibilityLabel="Loading"
      {...props}
      aria-hidden={!animating || props['aria-hidden']}
      accessibilityElementsHidden={!animating || props.accessibilityElementsHidden}
    >
      <AnimatePresence>
        {animating || !hidesWhenStopped ? (
          <MotiView
            key="ring"
            from={{ opacity: 0, scale: 0.8, width: 0 }}
            animate={{ opacity: 1, scale: 1, width: resolvedSize }}
            exit={{ opacity: 0, scale: 0.8, width: 0 }}
            transition={{
              type: 'timing',
              duration: reduced ? 0 : t.motion.fast,
              reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.Never,
            }}
            style={{ height: resolvedSize, overflow: 'hidden' }}
          >
            <View
              className={`inset-0 absolute rounded-full border ${resolvedTrackClassName}`}
              style={{ borderWidth: resolvedThickness }}
            />
            {/* The ring's classes go on a plain View, the component NativeWind registers; the wrapper only turns. */}
            <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
              <View
                className={`inset-0 absolute rounded-full border border-b-transparent border-l-transparent ${resolvedIndicatorClassName}`}
                style={{
                  borderWidth: resolvedThickness,
                  ...(color ? { borderTopColor: color, borderRightColor: color } : {}),
                }}
              />
            </Animated.View>
          </MotiView>
        ) : null}
      </AnimatePresence>
    </NativeView>
  );
});
