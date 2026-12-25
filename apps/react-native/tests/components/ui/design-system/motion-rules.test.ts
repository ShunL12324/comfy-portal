/** The interaction standard's timing as rules. */
import { designTokens as t } from '@/constants/design-tokens';
import {
  chevronRotation,
  duration,
  easingFor,
  hapticDue,
  staggerDelay,
} from '@/components/ui/design-system/motion-rules';

test('the standard’s new timings are tokens', () => {
  expect(t.motion).toMatchObject({ settle: 160, stagger: 32, feedbackHold: 1500, undoWindow: 5000, hapticGap: 80 });
  expect(t.easing.standard).toEqual([0.455, 0.03, 0.515, 0.955]);
  expect(t.opacity).toMatchObject({ pressed: 0.84, pressWash: 0.14, mediaEdge: 0.72, mediaInnerEdge: 0.48 });
  // No curve overshoots: every control point's y stays within 0–1.
  for (const [, y1, , y2] of Object.values(t.easing)) {
    expect(y1).toBeGreaterThanOrEqual(0);
    expect(y2).toBeLessThanOrEqual(1);
  }
});

test('Reduce Motion takes every app-level duration to zero', () => {
  expect(duration('base', false)).toBe(200);
  expect(duration('base', true)).toBe(0);
  expect(duration('progress', true)).toBe(0);
});

test('only the first three of a batch stagger, never an action, never under Reduce Motion', () => {
  expect([0, 1, 2, 3, 7].map((index) => staggerDelay(index, false))).toEqual([0, 32, 64, 64, 64]);
  expect(staggerDelay(2, false, true)).toBe(0);
  expect(staggerDelay(2, true)).toBe(0);
});

test('arrivals ease in with enter, departures with exit, swaps with standard', () => {
  expect(easingFor('arrive')).toBe('enter');
  expect(easingFor('leave')).toBe('exit');
  expect(easingFor('swap')).toBe('standard');
  expect(chevronRotation(true)).toBe('90deg');
  expect(chevronRotation(false)).toBe('0deg');
});

test('drag ticks merge to one per 80 ms', () => {
  expect(hapticDue(1000, undefined)).toBe(true);
  expect(hapticDue(1079, 1000)).toBe(false);
  expect(hapticDue(1080, 1000)).toBe(true);
});
