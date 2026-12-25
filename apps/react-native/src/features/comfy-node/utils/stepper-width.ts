import { designTokens as t } from '@/constants/design-tokens';
import { TOUCH_PLATFORMS } from '@/constants/touch-platforms';

/** The value column's narrowest width in `NumberInput`, where 1:2:1 starts to give. */
const VALUE_MIN = 64;
/** A tabular digit of body type is about 0.6 em wide. */
const DIGIT_EM = 0.6;
/** Painted 1-pt lines: the field's left and right edge, and the dividers either side of the value. */
const LINES = 4;

/** A − or + target's side: 44 pt on iOS, 48 dp on Android. */
export function stepperTarget(os: string): number {
  return (os === 'android' ? TOUCH_PLATFORMS.android : TOUCH_PLATFORMS.ios).target;
}

/**
 * The narrowest a stepper can be and still give − and + their platform targets and show its value whole: the two
 * targets, the value column (wider for long values and large text), the dividers and the edge. Two steppers share
 * a row only when both fit at this width; otherwise they stack.
 */
export function stepperMinWidth({ os, fontScale = 1, value = '' }: { os: string; fontScale?: number; value?: string }) {
  const digits = Math.ceil(value.length * t.type.body * DIGIT_EM * Math.max(1, fontScale)) + t.layout.label * 2;
  return stepperTarget(os) * 2 + Math.max(VALUE_MIN, digits) + LINES;
}
