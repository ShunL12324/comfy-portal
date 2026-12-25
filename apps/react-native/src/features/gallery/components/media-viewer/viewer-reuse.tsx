import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designColors, designTokens as t, iconStroke, type DesignMode } from '@/constants/design-tokens';
import { Continue, Info } from '@/constants/icons';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedReaction, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { Size } from './transition-geometry';

/** Both buttons sit against the bottom-right edges of the same window.
 * Keep the dimensions from their own layouts, before any animated transform. */
export interface ReuseSlot extends Size {
  right: number;
  bottom: number;
}

interface Props {
  mode: DesignMode;
  origin?: ReuseSlot;
  progress: SharedValue<number>;
  paired?: boolean;
  target?: Size;
  onTargetLayout?: (size: Size) => void;
  right?: number;
  bottom?: number;
  compact: boolean;
  narrow: boolean;
  disabled: boolean;
  parametersOnly?: boolean;
  onPress?: () => void;
  onTouchStart?: () => void;
  onTouchEnd?: () => void;
  onTouchCancel?: () => void;
  onPressIn?: () => void;
}

export function ViewerReuse({
  mode,
  origin,
  progress,
  paired,
  target,
  onTargetLayout,
  right = 0,
  bottom = 0,
  compact,
  narrow,
  disabled,
  parametersOnly,
  ...press
}: Props) {
  const c = useDesign();
  const Mark = parametersOnly ? Info : Continue;
  const label = parametersOnly ? 'Parameters' : 'Reuse settings';
  // Switch the foreground and its surface in one React commit. Fading the
  // two independently would leave grey lettering on grey halfway through.
  const hasSource = !!origin && !compact;
  const [atSource, setAtSource] = useState(hasSource);
  const syncSurface = useCallback(
    (source: boolean) => {
      // A delayed colour crossing must not undo a reversal at the finger.
      if (source === (hasSource && progress.get() < 0.5)) setAtSource(source);
    },
    [hasSource, progress],
  );
  useAnimatedReaction(
    () => hasSource && progress.get() < 0.5,
    (source, previous) => {
      if (source !== previous) scheduleOnRN(syncSurface, source);
    },
  );
  const sourceStyle = atSource && hasSource;
  const ink = sourceStyle ? designColors[mode].onSolid : c.media;
  const surface = sourceStyle ? designColors[mode].solid : c.onMedia;
  // The two resting slots never move. Their centres and dimensions give
  // both transforms, without a second native measurement racing the flight.
  const d =
    origin && target && !compact
      ? {
          x: right - origin.right + (target.width - origin.width) / 2,
          y: bottom - origin.bottom + (target.height - origin.height) / 2,
          sx: origin.width / target.width,
          sy: origin.height / target.height,
        }
      : null;
  const follow = useAnimatedStyle(() => {
    const p = progress.get();
    // Results keeps its original button until the first visible UI step.
    const opacity = paired ? (p > 0 ? 1 : 0) : d ? 1 : Math.max(0, (p - 0.58) / 0.42);
    const pointerEvents = p >= 0.87 ? ('auto' as const) : ('none' as const);
    if (!d) return { opacity, pointerEvents, transform: [] };
    const dx = 1 - p;
    return {
      opacity,
      pointerEvents,
      transform: [
        { translateX: dx * d.x },
        { translateY: dx * d.y },
        { scaleX: 1 + (d.sx - 1) * dx },
        { scaleY: 1 + (d.sy - 1) * dx },
      ],
    };
  });
  const lettering = useAnimatedStyle(() => {
    if (!d) return { transform: [] };
    const dx = 1 - progress.get();
    // The two capsules need not have matching widths. Keep type and icon
    // proportions constant while the capsule travels between them.
    return { transform: [{ scaleX: 1 / (1 + (d.sx - 1) * dx) }, { scaleY: 1 / (1 + (d.sy - 1) * dx) }] };
  });
  return (
    <View
      collapsable={false}
      onLayout={
        onTargetLayout
          ? ({
              nativeEvent: {
                layout: { width, height },
              },
            }) => {
              if (width > 0 && height > 0) onTargetLayout({ width, height });
            }
          : undefined
      }
      style={{ maxWidth: '100%', flexShrink: 1, alignSelf: 'flex-end' }}
    >
      <Animated.View testID="viewer-reuse-position" style={follow}>
        <Pressable
          cssInterop={false}
          disabled={disabled}
          {...press}
          accessibilityLabel={label}
          accessibilityRole="button"
          testID="viewer-reuse-settings"
          style={({ pressed }) => [
            styles.pill,
            {
              backgroundColor: surface,
              opacity: pressed ? t.opacity.pressed : 1,
              paddingHorizontal: compact ? 0 : narrow ? t.layout.inset : t.print.viewerPadding,
              minHeight: compact ? t.height.touch : t.print.viewerButton,
            },
          ]}
        >
          {({ pressed }) => (
            <Animated.View style={[styles.lettering, lettering]} pointerEvents="none">
              <Mark color={ink} size={t.icon.large} strokeWidth={iconStroke(t.icon.large)} pressed={pressed} />
              {!compact && (
                <Copy
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.86}
                  size={narrow ? 'label' : 'body'}
                  style={{ ...t.print.viewerType, fontFamily: t.font.medium, color: ink, flexShrink: 1 }}
                >
                  {label}
                </Copy>
              )}
            </Animated.View>
          )}
        </Pressable>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: t.height.touch,
    borderRadius: t.radius.pill,
  },
  lettering: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: t.layout.iconLabel,
  },
});
