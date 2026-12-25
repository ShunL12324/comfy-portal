/**
 * The touch rule as geometry: every tappable reaches 44 points, slop never reaches past
 * it into a neighbour, distinct actions keep 8 apart, and a sheet's drag band is a full 44 without covering content.
 */
import { designTokens as t } from '@/constants/design-tokens';
import {
  NATIVE_SWITCH,
  SWITCH_SCALE,
  TOUCH_GAP,
  TOUCH_TARGET,
  hitArea,
  sheetDragBand,
  switchSlop,
  touchSlop,
} from '@/components/ui/design-system/touch';

test('the target and the gap are the tokens', () => {
  expect(TOUCH_TARGET).toBe(44);
  expect(TOUCH_TARGET).toBe(t.height.touch);
  expect(TOUCH_GAP).toBe(8);
});

test('slop grows a small drawing to exactly 44, centred, and adds nothing to a side already there', () => {
  for (const [width, height] of [
    [16, 16],
    [18, 18],
    [26.5, 26.5],
    [36, 28],
    [44, 42],
    [120, 20],
  ]) {
    const slop = touchSlop(width, height);
    const area = hitArea(width, height, slop);
    expect(area.width).toBe(Math.max(44, width));
    expect(area.height).toBe(Math.max(44, height));
    expect(slop.left).toBe(slop.right);
    expect(slop.top).toBe(slop.bottom);
  }
  expect(touchSlop(44)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  expect(touchSlop(60, 50)).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
});

test('a hand-set slop shows what it misses or overshoots', () => {
  // The size swap's 23-point button with slop 11 reaches 45: a point into the next row.
  expect(hitArea(23, 23, 11)).toEqual({ width: 45, height: 45 });
  // The media clear's 26.5-point circle with slop 8 reaches 42.5: short of 44.
  expect(hitArea(26.5, 26.5, 8).height).toBe(42.5);
});

test('every switch size reaches 44 at its drawn scale, without overshooting by a point', () => {
  for (const size of Object.keys(SWITCH_SCALE) as (keyof typeof SWITCH_SCALE)[]) {
    const scale = SWITCH_SCALE[size];
    const slop = switchSlop(size);
    const area = hitArea(NATIVE_SWITCH.width, NATIVE_SWITCH.height, slop);
    expect(area.width * scale).toBeGreaterThanOrEqual(44);
    expect(area.height * scale).toBeGreaterThanOrEqual(44);
    expect(area.height * scale).toBeLessThan(44 + 2 * scale + 0.001);
  }
});

test('the sheet drag band is 44 and reaches no further than the content inset', () => {
  expect(sheetDragBand.drawn + sheetDragBand.reach).toBe(44);
  expect(sheetDragBand.height).toBe(44);
  expect(sheetDragBand.drawn).toBe(t.sheet.handleHeight);
  // Sheet content starts `layout.inset` below the handle, so the reach lies over padding, never a control.
  expect(t.sheet.dragWidth).toBeLessThanOrEqual(320 - 2 * (2 * t.height.touch + t.layout.inset));
  // The 32 × 3 grabber still fits in what the handle draws.
  expect(t.sheet.indicatorHeight).toBeLessThan(sheetDragBand.drawn);
});

describe('on Android the target is 48 dp, from the same token', () => {
  // Metro resolves `touch-platform.android.ts` on Android; here the module is swapped for it.
  const androidTouch = () => {
    let touch!: typeof import('@/components/ui/design-system/touch');
    let tokens!: typeof import('@/constants/design-tokens');
    jest.isolateModules(() => {
      jest.doMock('@/constants/touch-platform', () => jest.requireActual('@/constants/touch-platform.android'));
      tokens = jest.requireActual('@/constants/design-tokens');
      touch = jest.requireActual('@/components/ui/design-system/touch');
    });
    return { touch, t: tokens.designTokens };
  };

  test('the token, the slop and the switch reach 48', () => {
    const { touch, t: android } = androidTouch();
    expect(android.height.touch).toBe(48);
    expect(touch.TOUCH_TARGET).toBe(48);
    expect(touch.hitArea(16, 16, touch.touchSlop(16, 16))).toEqual({ width: 48, height: 48 });
    for (const size of Object.keys(touch.SWITCH_SCALE) as (keyof typeof touch.SWITCH_SCALE)[]) {
      const area = touch.hitArea(touch.NATIVE_SWITCH.width, touch.NATIVE_SWITCH.height, touch.switchSlop(size));
      expect(area.height * touch.SWITCH_SCALE[size]).toBeGreaterThanOrEqual(48);
    }
  });

  test('the sheet’s drag band is 48 and still reaches no further than the content inset', () => {
    const { touch, t: android } = androidTouch();
    expect(touch.sheetDragBand.height).toBe(48);
    expect(touch.sheetDragBand.drawn).toBe(android.sheet.handleHeight);
    expect(android.sheet.dragWidth).toBeLessThanOrEqual(320 - 2 * (android.height.touch * 2 + android.layout.inset));
  });

  test('iOS and web keep 44', () => {
    const { TOUCH_PLATFORMS } = jest.requireActual('@/constants/touch-platforms');
    expect(TOUCH_PLATFORMS.ios.target).toBe(44);
    expect(t.height.touch).toBe(44);
  });
});
