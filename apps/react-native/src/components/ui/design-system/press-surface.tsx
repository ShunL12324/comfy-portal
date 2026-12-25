import { Pressable } from '@/components/ui/pressable';
import { TransitionView } from './transition-view';
import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';
import { usePressFeedback } from './press-feedback';
import { useDesign } from './primitives';

type PressSurfaceProps = Omit<ComponentProps<typeof Pressable>, 'style' | 'onPressIn' | 'onPressOut' | 'children'> & {
  children?: ReactNode;
  /** Lock the target of a gesture without dispatching its action until release. */
  onPressIn?: () => void;
  onPressOut?: () => void;
  /** The surface's layout and fill. A plain style: a `({ pressed }) => …` function is dropped on native. */
  style?: StyleProp<ViewStyle>;
  /** Placement of the whole surface in its parent (margins, alignment). */
  outerStyle?: StyleProp<ViewStyle>;
  /**
   * How a press shows:
   * - `fade` (default): the whole surface dims to `opacity.pressed`, for a filled card or tile.
   * - `row`: a standalone row with space inside the rounded press ground, also beside a separate action.
   * - `wash`: fill the control's own bounds, e.g. a padded row clipped by its group or a shaped icon target.
   * - `media`: the image keeps its look and an inner edge appears (`onMedia`, with a `media` line inside it),
   *   readable on light and dark pictures alike.
   */
  feedback?: 'fade' | 'row' | 'wash' | 'media';
  /** The corners of the wash or the media edge: the surface's own. */
  radius?: number;
};

/** The media edge: 2 points of `onMedia`, then a 1-point `media` line just inside it. */
const MEDIA_EDGE = 2;
const MEDIA_INNER = 1;
const AT_REST = { opacity: 1 } as const;
const ROW_STYLE = {
  minHeight: t.height.touch,
  paddingHorizontal: t.layout.related,
  paddingVertical: t.layout.related,
};
// Let the fingertip reach the row edges, but keep the wash off the neighbouring separators.
const ROW_WASH = { top: t.layout.label, bottom: t.layout.label };

/**
 * A pressable row or surface with the shared press feedback (usePressFeedback). The fade runs on a TransitionView
 * around the Pressable. The wash and the media edge are layers inside it that never take a
 * touch or change the layout. Feedback shows in the frame the finger lands, and only `onPress`, on release, acts.
 */
export function PressSurface({
  style,
  outerStyle,
  onPressIn,
  onPressOut,
  children,
  feedback = 'fade',
  radius = feedback === 'row' ? t.radius.control : 0,
  ...props
}: PressSurfaceProps) {
  const press = usePressFeedback();
  const c = useDesign();
  const pressable = (
    <Pressable
      {...props}
      onPressIn={
        onPressIn
          ? () => {
              press.onPressIn();
              onPressIn();
            }
          : press.onPressIn
      }
      onPressOut={
        onPressOut
          ? () => {
              press.onPressOut();
              onPressOut();
            }
          : press.onPressOut
      }
      style={feedback === 'row' ? [ROW_STYLE, style] : style}
    >
      {(feedback === 'wash' || feedback === 'row') && press.touched ? (
        <TransitionView
          testID="press-wash"
          pointerEvents="none"
          animate={press.wash}
          transition={press.transition}
          style={[
            StyleSheet.absoluteFill,
            feedback === 'row' && ROW_WASH,
            { backgroundColor: c.ink, borderRadius: radius },
          ]}
        />
      ) : null}
      {children}
      {feedback === 'media' && press.touched ? (
        <TransitionView
          testID="press-media-edge"
          pointerEvents="none"
          animate={press.pressed ? AT_REST : HIDDEN}
          transition={press.transition}
          style={StyleSheet.absoluteFill}
        >
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: radius,
                borderWidth: MEDIA_EDGE,
                borderColor: c.onMedia,
                opacity: t.opacity.mediaEdge,
              },
            ]}
          />
          <View
            style={{
              position: 'absolute',
              top: MEDIA_EDGE,
              bottom: MEDIA_EDGE,
              left: MEDIA_EDGE,
              right: MEDIA_EDGE,
              borderRadius: Math.max(0, radius - MEDIA_EDGE),
              borderWidth: MEDIA_INNER,
              borderColor: c.media,
              opacity: t.opacity.mediaInnerEdge,
            }}
          />
        </TransitionView>
      ) : null}
    </Pressable>
  );
  // Only the fade animates the surface; a wash or a media edge is its own layer, so the wrapper is a plain view.
  if (feedback !== 'fade') return <View style={outerStyle}>{pressable}</View>;
  return (
    <TransitionView animate={press.animate} transition={press.transition} style={outerStyle}>
      {pressable}
    </TransitionView>
  );
}

const HIDDEN = { opacity: 0 } as const;
