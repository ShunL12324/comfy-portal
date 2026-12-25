/**
 * Undo instead of a confirm for a reversible local change: only the latest change is offered, the window is
 * five seconds of foreground time, and running out only hides the bar.
 */
import {
  NO_UNDO,
  expireUndo,
  offerUndo,
  pauseUndo,
  resumeUndo,
  takeUndo,
  undoTimeLeft,
} from '@/components/ui/design-system/undo-rules';

const hide = (key: string) => ({ key, label: `Hid ${key}`, undo: jest.fn() });

test('an offer lasts the undo window, then goes without running anything', () => {
  const offer = hide('ksampler');
  let state = offerUndo(NO_UNDO, offer, 1000);
  expect(undoTimeLeft(state, 1000)).toBe(5000);
  state = expireUndo(state, 5999);
  expect(state.offer).toBe(offer);
  state = expireUndo(state, 6000);
  expect(state).toBe(NO_UNDO);
  expect(offer.undo).not.toHaveBeenCalled();
});

test('a newer change replaces the offer with a full window; the earlier change stays done', () => {
  const first = hide('a');
  const second = hide('b');
  let state = offerUndo(NO_UNDO, first, 0);
  state = offerUndo(state, second, 4000);
  expect(state.offer).toBe(second);
  expect(undoTimeLeft(state, 4000)).toBe(5000);
  // A tap on the old bar undoes nothing.
  expect(takeUndo(state, 'a').run).toBeUndefined();
  const taken = takeUndo(state, 'b');
  expect(taken.run).toBe(second);
  expect(taken.state).toBe(NO_UNDO);
});

test('the clock stops in the background and resumes with what was left', () => {
  let state = offerUndo(NO_UNDO, hide('a'), 0);
  state = pauseUndo(state, 2000);
  expect(undoTimeLeft(state, 2000)).toBeUndefined();
  // Time passes while paused: nothing expires.
  expect(expireUndo(state, 60_000).offer).toBeDefined();
  state = resumeUndo(state, 60_000);
  expect(undoTimeLeft(state, 60_000)).toBe(3000);
  expect(expireUndo(state, 62_999).offer).toBeDefined();
  expect(expireUndo(state, 63_000)).toBe(NO_UNDO);
});

test('an offer made while paused waits with a full window', () => {
  let state = pauseUndo(offerUndo(NO_UNDO, hide('a'), 0), 100);
  state = offerUndo(state, hide('b'), 200);
  expect(state).toMatchObject({ paused: true });
  expect(undoTimeLeft(resumeUndo(state, 1000), 1000)).toBe(5000);
});
