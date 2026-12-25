import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

interface Presentation {
  id: number;
  shown?: boolean;
  closing?: boolean;
  dismissed?: boolean;
  next?: () => void;
}

/** A native iOS modal may still cover the navigator after visible became false.
 * Keep that presentation's continuation until onDismiss. An older dismissal must
 * not close or navigate away from an already reopened viewer. */
export function useViewerSession(visible: boolean, onClose: () => void, onShow?: () => void, onDismiss?: () => void) {
  const [{ active, id }, setState] = useState({ active: visible, id: 0 });
  if (active !== visible) setState({ active: visible, id: visible ? id + 1 : id });
  const current = useRef<Presentation | undefined>(undefined);
  useLayoutEffect(() => {
    current.current = { id };
    return () => {
      current.current = undefined;
    };
  }, [id]);
  const finish = useCallback(
    (next?: () => void) => {
      const session = current.current;
      if (session?.id !== id || session.closing || session.dismissed) return;
      session.closing = true;
      const wait = session.shown && Platform.OS === 'ios';
      if (wait) session.next = next;
      onClose();
      if (!wait) next?.();
    },
    [onClose, id],
  );
  const show = () => {
    const session = current.current;
    if (session?.id !== id || session.shown || session.closing || session.dismissed) return;
    session.shown = true;
    onShow?.();
  };
  const dismiss = () => {
    const session = current.current;
    if (session?.id !== id || session.dismissed) return;
    session.dismissed = true;
    const next = session.next;
    session.next = undefined;
    onDismiss?.();
    next?.();
  };
  return { id, finish, show, dismiss };
}
