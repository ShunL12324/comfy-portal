import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { useCallback, useLayoutEffect, useRef } from 'react';
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent, View } from 'react-native';

/** One memory per Run workspace. The panel may unmount between visits. */
export function createNodeListPosition() {
  let path: string[] = [];
  return {
    offsets: new Map<string, number>(),
    get expanded() {
      return path[0];
    },
    get path() {
      return path;
    },
    remember(pathToGroup: string[]) {
      path = pathToGroup;
    },
  };
}
export type NodeListPosition = ReturnType<typeof createNodeListPosition>;

interface ListContext {
  page: string;
  query: string;
  position?: NodeListPosition;
  bottomInset: number;
}

function frame(view: View | null) {
  const rect = view?.getBoundingClientRect?.();
  return rect?.height ? rect : undefined;
}

// A pin never moves or inserts a row here. Keep the scroll position only for
// page changes and for returning to the list within the same editor session.
export function useNodeListPosition<Row>({ page, query, bottomInset, position }: ListContext) {
  const list = useRef<FlatList<Row>>(null);
  const panel = useRef<View>(null);
  const offsets = useRef(position?.offsets ?? new Map<string, number>());
  const previousQuery = useRef(query);
  const follow = useRef<number | undefined>(undefined);
  const reduced = useMotionReduced();
  const move = useCallback((target: number) => {
    const offset = Math.max(0, target);
    offsets.current.set('', offset);
    list.current?.scrollToOffset({ offset, animated: false });
  }, []);
  const stop = useCallback(() => {
    if (follow.current !== undefined) cancelAnimationFrame(follow.current);
    follow.current = undefined;
  }, []);
  useLayoutEffect(() => {
    if (query && query !== previousQuery.current) offsets.current.delete(page);
    previousQuery.current = query;
    const offset = offsets.current.get(page) ?? 0;
    const task = requestAnimationFrame(() => {
      list.current?.scrollToOffset({ offset, animated: false });
    });
    return () => {
      cancelAnimationFrame(task);
      stop();
    };
  }, [page, query, stop]);
  useLayoutEffect(() => () => stop(), [reduced, stop]);

  // Make room for the first few rows, following the *chosen* header even
  // while the previous group above it is collapsing. A new touch takes over.
  function reveal(header: View | null) {
    stop();
    const host = frame(panel.current);
    const box = frame(header);
    if (!host || !box) return;
    const start = box.top - host.top;
    const room = host.height - bottomInset - box.height - (t.height.touch + t.layout.section) * 4;
    const end = Math.min(Math.max(t.layout.label, start), Math.max(t.layout.label, room));
    const begin = performance.now();
    const tick = () => {
      const current = frame(header);
      const panelBox = frame(panel.current);
      if (!current || !panelBox) return;
      const fraction = reduced ? 1 : Math.min(1, (performance.now() - begin) / t.motion.base);
      const next = end + (start - end) * (1 - fraction) ** 3;
      const delta = current.top - panelBox.top - next;
      if (Math.abs(delta) > 0.5) move((offsets.current.get('') ?? 0) + delta);
      follow.current = fraction < 1 ? requestAnimationFrame(tick) : undefined;
    };
    follow.current = requestAnimationFrame(tick);
  }

  return {
    list,
    panel,
    reveal,
    scroll: {
      onTouchStart: stop,
      onScrollBeginDrag: stop,
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) =>
        offsets.current.set(page, event.nativeEvent.contentOffset.y),
      scrollEventThrottle: 16,
    },
  };
}
