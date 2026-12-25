import { designTokens as t } from '@/constants/design-tokens';

/**
 * The overlay contract's decisions as plain functions,
 * so the shared sheet, action and menu components agree and Jest can check them.
 */

/** Centre a regular-width sheet. In a narrower landscape window its whole surface must clear the cutout. */
export function sheetFrame(windowWidth: number, left = 0, right = 0): { marginHorizontal: number } | undefined {
  const margin = windowWidth >= t.sheet.regularBreakpoint ? (windowWidth - t.sheet.regularWidth) / 2 : 0;
  const marginHorizontal = Math.max(margin, left, right);
  return marginHorizontal ? { marginHorizontal } : undefined;
}

// Gorhom percentages refer to the inset frame. Tall designs use the physical
// display and stop outside the top cutout even in a small landscape window.
export function tallSheetHeight(height: number, top: number) {
  return Math.max(t.height.field, Math.min(height * t.sheet.tallFraction, height - top - t.sheet.clearance));
}

/** The tallest a dynamically sized sheet grows before its content scrolls. */
export function sheetMaxHeight(windowHeight: number, topInset: number): number {
  return windowHeight - topInset - t.sheet.topGap;
}

/**
 * Where a destructive action stands decides how loud it is:
 * - `confirm`: the last step of an irreversible action (ConfirmDialog) — red filled, the one red fill;
 * - `entry`: a button in a form or details sheet that leads to that confirmation — red on the secondary edge;
 * - `inline`: a glyph in a toolbar, app bar or editor tool — red glyph, no fill of its own.
 */
export type DestructiveRole = 'confirm' | 'entry' | 'inline';

export function destructiveActionKind(role: DestructiveRole): 'primary' | 'secondary' | 'text' {
  return role === 'confirm' ? 'primary' : role === 'entry' ? 'secondary' : 'text';
}

/**
 * A Confirm's row: Cancel and the action, red filled while destructive. Once the action has completed no
 * button stands for the result: the content says it (a ready progress line) and the row is one primary
 * that leaves, never red and never disabled.
 */
export function confirmRow({ destructive, completed }: { destructive: boolean; completed: boolean }) {
  return completed ? { result: true, cancel: false, destructive: false } : { result: false, cancel: true, destructive };
}

/** A sheet closes on backdrop, drag and Android back only when it is dismissible and no task runs. */
export function sheetDismissible({ dismissible = true, busy = false }: { dismissible?: boolean; busy?: boolean }) {
  return dismissible && !busy;
}

type Span = { y: number; height: number };

/**
 * Where a sheet's content scrolls to so the focused field stands clear above the keyboard, as in iOS's
 * own forms, or `null` when it is in view already. Window points: `viewport` is
 * the sheet's scroll view, whose visible part ends at the keyboard's top; `offset` its scroll position.
 * A field taller than the visible part keeps its top in view.
 */
export function fieldRevealOffset({
  field,
  viewport,
  keyboardTop,
  footerHeight = 0,
  offset,
}: {
  field: Span;
  viewport: Span;
  keyboardTop: number;
  footerHeight?: number;
  offset: number;
}): number | null {
  const bottom = Math.min(viewport.y + viewport.height, keyboardTop) - footerHeight;
  if (bottom <= viewport.y || field.height <= 0) return null;
  if (field.y < viewport.y) {
    // Tabbing back to a row that is partly above the scroll view can happen without a new keyboard event.
    return offset > 0 ? Math.max(0, offset + field.y - viewport.y - t.layout.inset) : null;
  }
  const below = field.y + field.height + t.layout.inset - bottom;
  const room = field.y - t.layout.inset - viewport.y;
  if (below <= 0 || room <= 0) return null;
  return offset + Math.min(below, room);
}

/**
 * Where an anchored menu stands, in window points: above a control below it (the composer's +, by its
 * left edge and the distance from the window's bottom), or under a bar, centred on a point (the
 * conversation title).
 */
export type MenuAnchor = { left: number; bottom: number } | { top: number; centerX: number };

/** The menu card's position in the window, and which way it eases in from. */
export function menuPlacement(anchor: MenuAnchor) {
  if ('centerX' in anchor) {
    return { from: 'above' as const, style: { top: anchor.top, left: anchor.centerX - t.menu.width / 2 } };
  }
  return { from: 'below' as const, style: { left: anchor.left, bottom: anchor.bottom } };
}

/** Keep the working edges of a sheet aligned with its host page. */
export const sheetGutter = (width: number) =>
  width < t.navigation.compactWidth
    ? t.layout.inset
    : width >= t.sheet.regularBreakpoint
      ? t.sheet.tabletGutter
      : t.layout.gutter;
