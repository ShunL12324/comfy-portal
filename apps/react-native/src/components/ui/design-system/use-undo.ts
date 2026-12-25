import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState } from 'react-native';
import {
  NO_UNDO,
  expireUndo,
  offerUndo,
  pauseUndo,
  resumeUndo,
  takeUndo,
  undoTimeLeft,
  type UndoOffer,
  type UndoState,
} from './undo-rules';

/** Background or inactive (a system sheet over the app); an unknown state at launch counts as here. */
const away = (state: string | null | undefined) => state === 'background' || state === 'inactive';

/**
 * The undo offer of one list or panel (undo-rules.ts): `offer` after a reversible change, `undo` from the bar,
 * `dismiss` when the context goes away. The window stops while the app is in the background or a screen reader
 * is on, and the pending timer is cleared on unmount.
 */
export function useUndo() {
  const [state, setState] = useState<UndoState>(NO_UNDO);
  const stateRef = useRef(state);
  const update = useCallback((next: (current: UndoState) => UndoState) => {
    setState((current) => {
      const value = next(current);
      stateRef.current = value;
      return value;
    });
  }, []);

  // Background and a screen reader both stop the clock.
  const [background, setBackground] = useState(away(AppState.currentState));
  const [reader, setReader] = useState(false);
  useEffect(() => {
    let live = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((enabled) => live && setReader(enabled))
      .catch(() => {});
    const app = AppState.addEventListener('change', (next) => setBackground(away(next)));
    const sr = AccessibilityInfo.addEventListener('screenReaderChanged', setReader);
    return () => {
      live = false;
      app.remove();
      sr.remove();
    };
  }, []);
  const paused = background || reader;
  useEffect(() => {
    update((current) => (paused ? pauseUndo(current, Date.now()) : resumeUndo(current, Date.now())));
  }, [paused, update]);

  // One timer for the running window.
  useEffect(() => {
    const left = undoTimeLeft(state, Date.now());
    if (left === undefined) return;
    const timer = setTimeout(() => update((current) => expireUndo(current, Date.now())), left);
    return () => clearTimeout(timer);
  }, [state, update]);

  const offer = useCallback(
    (next: UndoOffer) => {
      update((current) => {
        const offered = offerUndo(current, next, Date.now());
        return paused ? pauseUndo(offered, Date.now()) : offered;
      });
    },
    [paused, update],
  );
  const undo = useCallback(
    (key: string) => {
      const { run, state: next } = takeUndo(stateRef.current, key);
      update(() => next);
      run?.undo();
    },
    [update],
  );
  const dismiss = useCallback(() => update(() => NO_UNDO), [update]);

  return { offer, undo, dismiss, current: state.offer };
}
