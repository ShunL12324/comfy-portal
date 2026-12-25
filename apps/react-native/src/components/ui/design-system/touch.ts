import type { Insets } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';

/**
 * Touch geometry: every tappable reaches the platform's target (44 pt
 * on iOS and web, 48 dp on Android: `height.touch`), distinct
 * actions keep 8 between their hit areas, and the drawing stays small. A plain module, so the rule is testable without
 * rendering a control.
 */

/** The smallest hit area of anything tappable: 44 pt on iOS and web, 48 dp on Android. */
export const TOUCH_TARGET = t.height.touch;
/** The least space between two distinct actions' hit areas. */
export const TOUCH_GAP = t.layout.related;

/** One-row bar, not including the status area. Keep the entire target even in landscape. */
export function appBarHeight({ width, height }: { width: number; height: number }) {
  const bar = t.navigation;
  if (height <= bar.shortWindow) return TOUCH_TARGET;
  return width < bar.compactWidth ? bar.compactHeight : bar.height;
}

/**
 * The `hitSlop` that grows a control drawn `width × height` to the platform target, centred. Never more than that:
 * slop past the target reaches into a neighbour's. A side already at the target gets none.
 */
export function touchSlop(width: number, height: number = width): Insets {
  const x = Math.max(0, (TOUCH_TARGET - width) / 2);
  const y = Math.max(0, (TOUCH_TARGET - height) / 2);
  return { top: y, bottom: y, left: x, right: x };
}

/** The hit area a control drawn `width × height` reaches with `slop` (a number applies to every side). */
export function hitArea(width: number, height: number, slop: number | Insets = 0) {
  const s = typeof slop === 'number' ? { top: slop, bottom: slop, left: slop, right: slop } : slop;
  return {
    width: width + (s.left ?? 0) + (s.right ?? 0),
    height: height + (s.top ?? 0) + (s.bottom ?? 0),
  };
}

/** The reach is centred over the title, away from the trailing and leading buttons. */
export const sheetDragBand = {
  drawn: t.sheet.handleHeight,
  reach: TOUCH_TARGET - t.sheet.handleHeight,
  height: TOUCH_TARGET,
} as const;

/** The scale Gluestack's switch sizes draw the platform switch at (components/ui/switch: scale-75 / -100 / -125). */
export const SWITCH_SCALE = { sm: 0.75, md: 1, lg: 1.25 } as const;
/** The platform switch's own frame before scaling (UISwitch). */
export const NATIVE_SWITCH = { width: 51, height: 31 } as const;

/**
 * Slop for a switch drawn at `scale`, in the switch's own coordinates (the transform scales its slop too), so the
 * hit area reaches the target at any size without moving the row's layout.
 */
export function switchSlop(size: keyof typeof SWITCH_SCALE): Insets {
  const scale = SWITCH_SCALE[size];
  const reach = (side: number) => Math.max(0, Math.ceil((TOUCH_TARGET / scale - side) / 2));
  const x = reach(NATIVE_SWITCH.width);
  const y = reach(NATIVE_SWITCH.height);
  return { top: y, bottom: y, left: x, right: x };
}
