import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Keep the draft above the native sheet. A swipe already under way when Save
 * starts can finish before storage responds. On failure remount the sheet over
 * the same draft. On success dispatch exactly once, after both completions.
 */
export function useEnvironmentSheet(onClose: () => void) {
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [presentation, setPresentation] = useState(0);
  const generation = useRef(0);
  const live = useRef(true);
  const pending = useRef(false);
  const closing = useRef(false);
  const dismissed = useRef(false);
  const next = useRef<(() => void) | undefined>(undefined);
  const finished = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const flush = () => {
    if (!live.current || finished.current) return;
    finished.current = true;
    (next.current ?? onClose)();
  };
  // Native events can outlive their sheet while it is closing, or after a
  // failed save has already presented a fresh sheet over the same draft.
  const inactive = () =>
    presentation !== generation.current ||
    closing.current ||
    pending.current ||
    !!next.current ||
    finished.current ||
    !live.current;
  const close = () => {
    if (inactive()) return;
    closing.current = true;
    setOpen(false);
  };
  const leave = (action: () => void) => {
    if (inactive()) return;
    next.current = action;
    if (dismissed.current) flush();
    else setOpen(false);
  };
  const submit = async (write: () => Promise<(() => void) | void>) => {
    if (inactive()) return;
    pending.current = true;
    setBusy(true);
    let success: (() => void) | void;
    try {
      success = await write();
    } finally {
      pending.current = false;
      if (live.current) setBusy(false);
    }
    if (!live.current) return;
    if (success) leave(success);
    else if (dismissed.current) {
      dismissed.current = false;
      setPresentation(++generation.current);
      setOpen(true);
    }
  };
  const onDismiss = () => {
    if (presentation !== generation.current) return;
    if (pending.current) dismissed.current = true;
    else flush();
  };
  return {
    presentation,
    busy,
    close,
    leave,
    submit,
    sheet: { open, onClose: close, onDismiss, dismissible: !busy },
  };
}
