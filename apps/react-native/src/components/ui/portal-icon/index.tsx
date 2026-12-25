import { forwardRef, type ForwardRefExoticComponent } from 'react';
import { Platform, StyleSheet, type TextStyle } from 'react-native';
import Svg, { Path, type SvgProps } from 'react-native-svg';
import { designColors, designTokens as t, iconStroke } from '@/constants/design-tokens';
import { glyphs, type GlyphLayer, type GlyphName } from './artwork';
import { drawingFor, nextCue, type IconInputs, type MotionName } from './cues';
import { pathAt, scalarAt } from './tracks';

export interface PortalIconProps extends SvgProps, IconInputs {
  size?: number | string;
  className?: string;
  nonScalingStroke?: boolean;
  'data-testid'?: string;
}

export type PortalIcon = ForwardRefExoticComponent<PortalIconProps>;

function drawing(name: GlyphName | MotionName, mode?: IconInputs['mode']) {
  if (name in glyphs) {
    const layers: readonly GlyphLayer[] = glyphs[name as GlyphName];
    return { layers };
  }
  const motion = name as MotionName;
  const { plates } = drawingFor(motion);
  const frame = nextCue(motion, { mode }, true).target;
  const layers: GlyphLayer[] = plates.flatMap(({ path, width, opacity }) => {
    const alpha = scalarAt(opacity, frame);
    return alpha === 0 ? [] : [[pathAt(path, frame), width, alpha] as const];
  });
  return { motion, layers };
}

export function portalIcon(name: GlyphName | MotionName, staticMode?: IconInputs['mode']): PortalIcon {
  // Resolve one drawing on first use. Non-interactive instances (including
  // long lists) render only the visible paths, without motion subscriptions.
  let art: ReturnType<typeof drawing> | undefined;
  const Icon = forwardRef<Svg, PortalIconProps>(function PortalGlyph(props, ref) {
    const {
      size = t.icon.hero,
      width = size,
      height = size,
      stroke,
      strokeWidth,
      color,
      style,
      nonScalingStroke,
      mode,
      split,
      eventKey,
      count,
      active,
      pressed,
      ...rest
    } = props;
    const { motion, layers } = (art ??= drawing(name, staticMode));
    // Toast and Gluestack controls supply their semantic foreground in style
    // arrays. An explicit stroke wins over color, then resolve the style.
    const resolvedStyle = StyleSheet.flatten(style);
    const styleColor = (resolvedStyle as TextStyle | undefined)?.color;
    // Match native SVG sizing next to long, truncating labels in a web flex row.
    const box = Platform.OS === 'web' ? { flexShrink: 0, ...resolvedStyle } : style;
    const fallback = Platform.OS === 'web' ? 'currentColor' : designColors.light.ink;
    const ink = typeof stroke === 'string' && stroke !== 'currentColor' ? stroke : (color ?? styleColor ?? fallback);
    const pixels = Number(width) || t.icon.hero;
    const weight =
      nonScalingStroke && strokeWidth ? (Number(strokeWidth) * 24) / pixels : (strokeWidth ?? iconStroke(pixels));

    const controlled =
      motion &&
      !staticMode &&
      ('eventKey' in props ||
        'split' in props ||
        'active' in props ||
        'pressed' in props ||
        mode != null ||
        count != null);
    let content;
    if (controlled) {
      // Keep static SVGs usable before Worklets initializes, including early
      // startup notices. Load synchronously so the first controlled frame is present.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { AnimatedPlates } = require('./animated-plates') as typeof import('./animated-plates');
      content = <AnimatedPlates name={motion} ink={ink} input={{ mode, split, eventKey, count, active, pressed }} />;
    } else {
      content = layers.map(([d, line, opacity], index) => (
        <Path
          key={index}
          d={d}
          opacity={opacity}
          {...(line === 0 ? { fill: ink, stroke: 'none' } : { stroke: ink, strokeWidth: line ?? weight })}
        />
      ));
    }
    return (
      <Svg
        ref={ref}
        width={width}
        height={height}
        style={box}
        viewBox="0 0 24 24"
        color={ink}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
        {...rest}
      >
        {content}
      </Svg>
    );
  });
  Icon.displayName = name;
  return Icon;
}
