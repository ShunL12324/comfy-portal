import { useLayoutEffect, useRef } from 'react';
import type { FlatList, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/** A search starts at its first match, even if the original list was scrolled
 * far enough to hide the filter controls. Exiting returns to the previous rows.
 * Opening a detail or the assistant doesn't reset the current query or position. */
export function useEnvironmentList<T>(searching: boolean, criteria: string) {
  const ref = useRef<FlatList<T>>(null);
  const savedOffset = useRef(0);
  const active = useRef(false);
  const restoring = useRef(false);
  useLayoutEffect(() => {
    if (!active.current && !searching) return;
    active.current = searching;
    restoring.current = !searching;
    const frame = requestAnimationFrame(() => {
      ref.current?.scrollToOffset({ offset: searching ? 0 : savedOffset.current, animated: false });
      restoring.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [searching, criteria]);
  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!active.current && !restoring.current) savedOffset.current = Math.max(0, nativeEvent.contentOffset.y);
  };
  return { ref, onScroll };
}
