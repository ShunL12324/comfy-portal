import { designTokens as t } from '@/constants/design-tokens';

/**
 * The interaction standard's timing rules as plain functions, so
 * they are testable without Reanimated. State, semantics and hit areas change with the event; motion only shows
 * the change, and nothing (a request, navigation, unlocking a control) waits on an animation.
 */

export type MotionToken = keyof typeof t.motion;
export type EasingName = keyof typeof t.easing;

/** A duration from the tokens, or 0 under Reduce Motion: app-level durations, offsets and staggers all go to zero. */
export function duration(token: MotionToken, reduced: boolean): number {
  return reduced ? 0 : t.motion[token];
}

/**
 * The delay of the `index`th new secondary element of one batch: 0, 32, 64 for the first three, and the rest with
 * the third. Actions never wait (`action`), and Reduce Motion drops the stagger.
 */
export function staggerDelay(index: number, reduced: boolean, action = false): number {
  if (reduced || action || index <= 0) return 0;
  return Math.min(index, 2) * t.motion.stagger;
}

/** Which curve a change takes: arrivals, refills and restores `enter`; departures `exit`; swaps in place `standard`. */
export function easingFor(change: 'arrive' | 'leave' | 'swap'): EasingName {
  return change === 'arrive' ? 'enter' : change === 'leave' ? 'exit' : 'standard';
}

/** Rotation of a disclosure chevron: 90° open, 0 closed. */
export function chevronRotation(open: boolean): string {
  return open ? '90deg' : '0deg';
}

/**
 * Selection haptics while dragging, at most one per `hapticGap`: whether a tick at `now` may fire after the last
 * one at `last` (undefined when none fired yet).
 */
export function hapticDue(now: number, last: number | undefined): boolean {
  return last === undefined || now - last >= t.motion.hapticGap;
}
