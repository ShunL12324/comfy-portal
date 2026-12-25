import { useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { pageFromOffset } from '@/features/gallery/components/media-viewer/media-viewer-utils';
import type { ResultPagerProps } from './result-pager-props';

export function ResultPager({ resultsKey, index, onPreview, onSelect, onInteract, snap, children }: ResultPagerProps) {
  const pager = useRef<ScrollView>(null);
  const [width, setWidth] = useState(0);
  const current = useRef({ key: resultsKey, index, width });
  const requested = useRef<{ index: number; snap: boolean }>(undefined);
  const foreground = useRef(index);
  useLayoutEffect(() => {
    if (!width) return;
    const before = current.current;
    const reset = before.key !== resultsKey || before.width !== width;
    const request = requested.current;
    if (!reset && (request?.index ?? before.index) === index && !(snap && request && !request.snap)) return;
    // A pointer can take over before a programmatic scroll finishes. Retain
    // the last physical page so cancelling that request cannot scroll it back.
    if (reset || snap) {
      foreground.current = index;
      current.current = { key: resultsKey, index, width };
    }
    requested.current = reset && index === 0 ? undefined : { index, snap: reset || snap };
    pager.current?.scrollTo({ x: index * width, animated: !snap && !reset });
  }, [resultsKey, index, snap, width]);

  return (
    <View
      style={{ flex: 1 }}
      testID="run-results-pager"
      onLayout={({ nativeEvent }) => {
        if (nativeEvent.layout.width > 0) setWidth(nativeEvent.layout.width);
      }}
      onPointerDown={() => {
        onInteract?.();
        requested.current = undefined;
      }}
    >
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        onScroll={({ nativeEvent }) => {
          if (!width || current.current.key !== resultsKey || current.current.width !== width) return;
          const x = nativeEvent.contentOffset.x;
          const page = pageFromOffset(x, width, children.length);
          // RN Web sends a final scroll event, but no native momentum-end event.
          if (Math.abs(x - page * width) > 1) {
            if (page !== foreground.current && !requested.current?.snap) onPreview?.(page);
            foreground.current = page;
            return;
          }
          if (requested.current && requested.current.index !== page) return;
          foreground.current = page;
          requested.current = undefined;
          current.current = { key: resultsKey, index: page, width };
          onSelect(page);
        }}
        style={{ flex: 1 }}
      >
        {children.map((child, i) => (
          <View key={i} style={{ width, height: '100%' }}>
            {child}
          </View>
        ))}
      </ScrollView>
    </View>
  );
}
