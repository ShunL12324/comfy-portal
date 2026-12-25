import { designTokens as t } from '@/constants/design-tokens';
import { fitRect, offsetRect, type Size } from './transition-geometry';

interface Insets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** One set of bounds for display, initial flight and return. Short screens
 * use the actual side room of the fitted photo instead of covering it. */
export function viewerLayout(bounds: Size, insets: Insets, aspect?: number) {
  const { width, height } = bounds;
  const side = Math.max(insets.left, insets.right);
  const top = insets.top + t.height.touch + t.layout.related;
  const bottom = insets.bottom + t.height.action + 2 * t.layout.related;
  const usable = width - 2 * side;
  const gap = aspect ? (usable - height * aspect) / 2 : 0;
  const outer = t.layout.field;
  const minimum = t.height.touch + outer * 2;
  // Close and position at the top, then three separate 44/48 point targets.
  const wings =
    height < 530 &&
    width > height &&
    gap >= minimum &&
    height - insets.top - insets.bottom >= 5 * t.height.touch + outer * 3;
  const compact = wings ? gap < 4 * t.height.touch + outer * 2 : usable < 306;
  const gutter = wings || usable <= 360 ? outer : t.layout.gutter;
  const clear = wings ? 0 : Math.min(Math.max(top, bottom), Math.max(0, (height - t.height.touch) / 2));
  const area = { width: Math.max(1, usable), height: Math.max(1, height - 2 * clear) };
  return { wings, compact, gutter, side, top, bottom, area };
}

export function viewerImageRect(aspect: number, bounds: Size, area?: Size) {
  if (!area) return fitRect(aspect, bounds);
  return offsetRect(fitRect(aspect, area), (bounds.width - area.width) / 2, (bounds.height - area.height) / 2);
}
