import { designTokens as t } from '@/constants/design-tokens';

/**
 * Undo instead of a confirm, for a reversible local change: the
 * change happens at once, and the bar offers to reverse that one change for `motion.undoWindow`. Only the latest
 * change is offered; an earlier one stays as it was done. Running out only hides the bar: it never commits or
 * deletes anything. The clock stops while the app is in the background or a screen reader is reading.
 *
 * Plain state and transitions, so the timing is testable with a fake clock; `useUndo` drives it.
 */

export interface UndoOffer {
  /** Identifies the change, so a newer one replaces it and a stale undo can be refused. */
  key: string;
  /** What happened, in words: "Hid KSampler". */
  label: string;
  /** Reverses exactly this change. A change made to the same thing since must not be overwritten (the caller checks). */
  undo: () => void;
}

export type UndoState =
  | { offer?: undefined }
  | { offer: UndoOffer; deadline: number; paused: false }
  | { offer: UndoOffer; remaining: number; paused: true };

export const NO_UNDO: UndoState = {};

/** A new change: it replaces whatever was offered, with a full window. */
export function offerUndo(state: UndoState, offer: UndoOffer, now: number, window = t.motion.undoWindow): UndoState {
  if (state.offer && state.paused) return { offer, remaining: window, paused: true };
  return { offer, deadline: now + window, paused: false };
}

/** Stop the clock (background, a screen reader): what is left is kept. */
export function pauseUndo(state: UndoState, now: number): UndoState {
  if (!state.offer || state.paused) return state;
  return { offer: state.offer, remaining: Math.max(0, state.deadline - now), paused: true };
}

/** Run the clock again with what was left. */
export function resumeUndo(state: UndoState, now: number): UndoState {
  if (!state.offer || !state.paused) return state;
  return { offer: state.offer, deadline: now + state.remaining, paused: false };
}

/** The window ran out: the bar goes, and the change stays as it was made. */
export function expireUndo(state: UndoState, now: number): UndoState {
  if (!state.offer || state.paused || now < state.deadline) return state;
  return NO_UNDO;
}

/** How long until the offer runs out, or undefined while there is none or the clock is stopped. */
export function undoTimeLeft(state: UndoState, now: number): number | undefined {
  if (!state.offer || state.paused) return undefined;
  return Math.max(0, state.deadline - now);
}

/**
 * Take the offer to undo it: `key` must still be the one offered (a tap on a bar that already moved on to a newer
 * change undoes nothing). Returns the offer to run and the state after.
 */
export function takeUndo(state: UndoState, key: string): { run?: UndoOffer; state: UndoState } {
  if (!state.offer || state.offer.key !== key) return { state };
  return { run: state.offer, state: NO_UNDO };
}
