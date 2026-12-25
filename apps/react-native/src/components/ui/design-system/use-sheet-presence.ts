import { useCallback, useLayoutEffect, useRef, useState } from 'react';

/**
 * Keep the children mounted for the exit, including when a close is reversed.
 * Only a callback belonging to the most recent opening can finish that exit.
 * The identity lives in the callback, never in a React key that would replace the input.
 */
export function useSheetPresence(open: boolean) {
  const [state, setState] = useState(() => ({ open, ticket: open ? Symbol() : null }));
  if (state.open !== open) {
    setState({ open, ticket: open ? Symbol() : state.ticket });
  }
  const { ticket } = state;
  const active = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    active.current = ticket;
    return () => {
      active.current = null;
    };
  }, [ticket]);
  const finishDismissal = useCallback(() => {
    if (!ticket || active.current !== ticket) return false;
    active.current = null;
    setState({ open: false, ticket: null });
    return true;
  }, [ticket]);
  return { mounted: ticket !== null, finishDismissal };
}
