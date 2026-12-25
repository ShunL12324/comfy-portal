import { createContext, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import {
  Keyboard,
  // eslint-disable-next-line tokens/no-unmanaged-fonts -- Only the native focus owner is read.
  TextInput,
  type HostInstance,
  type KeyboardEvent,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
  type TextInputProps,
} from 'react-native';
import { fieldRevealOffset } from './overlay-rules';
import { isTopSheet } from './sheet-stack';
import { useMotionReduced } from './use-motion-reduced';

const InputFocus = createContext<(() => void) | null>(null);
export const SheetInputProvider = InputFocus.Provider;

/** The input reports only to the scroll view it belongs to. A page behind the sheet has no provider. */
export function useSheetInputFocus(onFocus: TextInputProps['onFocus']) {
  const notify = useContext(InputFocus);
  const report = useCallback<NonNullable<TextInputProps['onFocus']>>(
    (event) => {
      notify?.();
      onFocus?.(event);
    },
    [notify, onFocus],
  );
  return notify ? report : onFocus;
}

type ScrollHost = Pick<ScrollView, 'scrollTo'> & Pick<HostInstance, 'measureInWindow'>;
function isScrollHost(view: object | null): view is ScrollHost {
  return !!view && 'scrollTo' in view && 'measureInWindow' in view;
}

/**
 * Gorhom raises the sheet but does not move its scroll position. Keep the focused
 * field visible when focus moves with the keyboard already up. Native measurements
 * are asynchronous, so only the newest read from the same field and scroll can move it.
 */
export function useSheetInput(sheetId: string, open: boolean, hasFooter: boolean) {
  const reduced = useMotionReduced();
  const scroll = useRef<ScrollHost | null>(null);
  const field = useRef<HostInstance | null>(null);
  const keyboard = useRef<number | undefined>(undefined);
  const footer = useRef(0);
  const offset = useRef(0);
  const pending = useRef<number | undefined>(undefined);
  const revision = useRef(0);

  const cancel = useCallback(() => {
    ++revision.current;
    if (pending.current !== undefined) cancelAnimationFrame(pending.current);
    pending.current = undefined;
  }, []);

  const reveal = useCallback(() => {
    cancel();
    const input = field.current;
    const keyboardTop = keyboard.current;
    if (!open || !input || keyboardTop === undefined) return;
    const token = revision.current;
    const current = () =>
      token === revision.current && isTopSheet(sheetId) && TextInput.State?.currentlyFocusedInput?.() === input;
    pending.current = requestAnimationFrame(() => {
      pending.current = undefined;
      const view = scroll.current;
      if (!view || !current()) return;
      view.measureInWindow((x, y, width, height) => {
        if (!current() || height <= 0 || width <= 0) return;
        input.measureInWindow((left, top, w, h) => {
          if (!current() || w <= 0 || left < x - 1 || left + w > x + width + 1) return;
          const to = fieldRevealOffset({
            field: { y: top, height: h },
            viewport: { y, height },
            keyboardTop,
            footerHeight: hasFooter ? footer.current : 0,
            offset: offset.current,
          });
          if (to !== null) view.scrollTo({ y: to, animated: !reduced });
        });
      });
    });
  }, [cancel, hasFooter, open, reduced, sheetId]);

  useLayoutEffect(() => {
    if (!open) {
      // A cancelled dismissal may reopen this instance after the keyboard hid unobserved.
      keyboard.current = undefined;
      field.current = null;
      return;
    }
    const update = (event: KeyboardEvent) => {
      keyboard.current = event.endCoordinates.screenY;
      reveal();
    };
    const hide = () => {
      keyboard.current = undefined;
      cancel();
    };
    const listeners = [
      Keyboard.addListener('keyboardDidShow', update),
      Keyboard.addListener('keyboardDidChangeFrame', update),
      Keyboard.addListener('keyboardDidHide', hide),
    ];
    return () => {
      listeners.forEach((listener) => listener.remove());
      cancel();
    };
  }, [cancel, open, reveal]);

  const onFocus = useCallback(() => {
    field.current = TextInput.State?.currentlyFocusedInput?.() ?? null;
    keyboard.current ??= Keyboard.metrics?.()?.screenY;
    reveal();
  }, [reveal]);
  const ref = useCallback(
    (view: object | null) => {
      cancel();
      scroll.current = isScrollHost(view) ? view : null;
      offset.current = 0;
    },
    [cancel],
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const next = event.nativeEvent.contentOffset.y;
      if (offset.current !== next) cancel();
      offset.current = next;
    },
    [cancel],
  );
  const onFooterLayout = useCallback(
    (event: LayoutChangeEvent) => {
      footer.current = event.nativeEvent.layout.height;
      reveal();
    },
    [reveal],
  );
  return { onFocus, ref, onScroll, onFooterLayout, onLayout: reveal };
}
