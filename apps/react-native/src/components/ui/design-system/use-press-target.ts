import { useLayoutEffect, useRef } from 'react';

interface Contact {
  target: string;
  valid: boolean;
}

/**
 * One physical gesture may span two React commits. Bind to the actual subject as
 * well as the action. A → B → A still cancels the original contact. VoiceOver
 * and keyboards may activate without a pointer and use the visible target.
 */
export function usePressTarget(
  target: string,
  activate: (() => void) | undefined,
  ready?: () => boolean,
  engage?: () => void,
) {
  const contact = useRef<Contact | undefined>(undefined);
  const active = useRef<string | undefined>(target);
  useLayoutEffect(() => {
    active.current = target;
    return () => {
      active.current = undefined;
      if (contact.current) contact.current.valid = false;
    };
  }, [target]);
  useLayoutEffect(() => {
    if (!activate && contact.current) contact.current.valid = false;
  }, [activate]);

  const start = () => {
    const valid = !!activate && active.current === target && (!ready || ready());
    contact.current = { target, valid };
    if (valid) engage?.();
  };
  const end = () => {
    // Pressability sends the release in this event turn. A cancelled drag
    // must not leave a stale target for a later accessibility activation.
    const previous = contact.current;
    queueMicrotask(() => {
      if (contact.current === previous) contact.current = undefined;
    });
  };
  return {
    onTouchStart: start,
    onTouchEnd: end,
    onTouchCancel: end,
    onPressIn: () => {
      if (!contact.current) start();
    },
    onPress: activate
      ? () => {
          const down = contact.current;
          contact.current = undefined;
          if (!down) engage?.();
          if (active.current !== target || (down && (!down.valid || down.target !== target)) || (ready && !ready()))
            return;
          return activate();
        }
      : undefined,
  };
}
