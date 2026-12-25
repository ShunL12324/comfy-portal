/**
 * The overlay contract: sheet width and height, how loud a destructive action
 * is for where it stands, a Confirm's action across its states, when a sheet may be dismissed, and
 * where an anchored menu stands.
 */
import {
  confirmRow,
  destructiveActionKind,
  fieldRevealOffset,
  menuPlacement,
  sheetDismissible,
  sheetFrame,
  sheetMaxHeight,
} from '@/components/ui/design-system/overlay-rules';
import { designTokens as t } from '@/constants/design-tokens';

describe('sheetFrame', () => {
  it('spans a phone window', () => {
    expect(sheetFrame(390)).toBeUndefined();
    expect(sheetFrame(t.sheet.regularBreakpoint - 1)).toBeUndefined();
  });

  it('is 540 wide and centred on a regular-width window', () => {
    expect(t.sheet.regularWidth).toBe(540);
    expect(sheetFrame(1024)).toEqual({ marginHorizontal: (1024 - 540) / 2 });
    expect(sheetFrame(t.sheet.regularBreakpoint)).toEqual({ marginHorizontal: (768 - 540) / 2 });
  });
});

describe('sheetMaxHeight', () => {
  it('leaves the top safe area and a 16-point gap above the tallest sheet', () => {
    expect(sheetMaxHeight(844, 47)).toBe(844 - 47 - 16);
  });
});

it('clears a landscape cutout without charging the same inset inside a centred 540pt sheet', () => {
  expect(sheetFrame(667, 44, 0)).toEqual({ marginHorizontal: 44 });
  expect(sheetFrame(667, 0, 44)).toEqual({ marginHorizontal: 44 });
  expect(sheetFrame(844, 59, 59)).toEqual({ marginHorizontal: 152 });
  expect(sheetFrame(390, 0, 0)).toBeUndefined();
});

describe('fieldRevealOffset', () => {
  // A sheet lifted over the keyboard: its scroll view starts at 80 and runs to 780, the keyboard's top is 500.
  const viewport = { y: 80, height: 700 };
  const keyboardTop = 500;

  it('moves back up to an input clipped by the scroll view after changing focus', () => {
    expect(fieldRevealOffset({ field: { y: 66, height: 44 }, viewport, keyboardTop, offset: 124 })).toBe(94);
    expect(fieldRevealOffset({ field: { y: 66, height: 44 }, viewport, keyboardTop, offset: 20 })).toBe(0);
    expect(fieldRevealOffset({ field: { y: 66, height: 44 }, viewport, keyboardTop, offset: 0 })).toBeNull();
  });

  it('ignores empty geometry while the keyboard and panel are changing places', () => {
    expect(fieldRevealOffset({ field: { y: 450, height: 44 }, viewport, keyboardTop: 0, offset: 82 })).toBeNull();
    expect(fieldRevealOffset({ field: { y: 550, height: 0 }, viewport, keyboardTop, offset: 82 })).toBeNull();
  });

  it('leaves a field already clear of the keyboard where it is', () => {
    expect(fieldRevealOffset({ field: { y: 300, height: 42 }, viewport, keyboardTop, offset: 0 })).toBeNull();
    expect(
      fieldRevealOffset({ field: { y: 500 - 42 - t.layout.inset, height: 42 }, viewport, keyboardTop, offset: 0 }),
    ).toBeNull();
  });

  it('scrolls a field under the keyboard just clear of it, 16 above its top', () => {
    expect(fieldRevealOffset({ field: { y: 520, height: 42 }, viewport, keyboardTop, offset: 30 })).toBe(
      30 + 520 + 42 + t.layout.inset - 500,
    );
  });

  it('ends at the scroll view when it stops above the keyboard', () => {
    expect(
      fieldRevealOffset({ field: { y: 380, height: 42 }, viewport: { y: 80, height: 320 }, keyboardTop, offset: 0 }),
    ).toBe(380 + 42 + t.layout.inset - 400);
  });

  it('keeps the top of a field taller than the room in view', () => {
    expect(fieldRevealOffset({ field: { y: 300, height: 400 }, viewport, keyboardTop, offset: 0 })).toBe(
      300 - t.layout.inset - 80,
    );
  });

  it('leaves a field whose top is already at the top alone', () => {
    expect(fieldRevealOffset({ field: { y: 90, height: 600 }, viewport, keyboardTop, offset: 0 })).toBeNull();
  });
});

describe('destructiveActionKind', () => {
  it('fills only the final confirm', () => {
    expect(destructiveActionKind('confirm')).toBe('primary');
  });

  it('keeps an entry on the line edge and an inline glyph bare', () => {
    expect(destructiveActionKind('entry')).toBe('secondary');
    expect(destructiveActionKind('inline')).toBe('text');
  });
});

describe('confirmRow', () => {
  it('is Cancel and a red filled action while a destructive action is pending', () => {
    expect(confirmRow({ destructive: true, completed: false })).toEqual({
      result: false,
      cancel: true,
      destructive: true,
    });
  });

  it('reports a completed action in the content, with one primary that leaves', () => {
    expect(confirmRow({ destructive: true, completed: true })).toEqual({
      result: true,
      cancel: false,
      destructive: false,
    });
  });

  it('uses the ordinary primary for a non-destructive confirm', () => {
    expect(confirmRow({ destructive: false, completed: false }).destructive).toBe(false);
  });
});

describe('sheetDismissible', () => {
  it('dismisses by default and locks while busy or when the flow forbids it', () => {
    expect(sheetDismissible({})).toBe(true);
    expect(sheetDismissible({ busy: true })).toBe(false);
    expect(sheetDismissible({ dismissible: false })).toBe(false);
  });
});

describe('menuPlacement', () => {
  it('stands a menu above a control below it, easing up', () => {
    expect(menuPlacement({ left: 16, bottom: 80 })).toEqual({ from: 'below', style: { left: 16, bottom: 80 } });
  });

  it('centres a menu under a bar on a point, easing down', () => {
    expect(menuPlacement({ top: 100, centerX: 400 })).toEqual({
      from: 'above',
      style: { top: 100, left: 400 - t.menu.width / 2 },
    });
  });
});
