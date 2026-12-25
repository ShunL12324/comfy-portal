import { relatedPrints } from '../print-structure';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { PrintStrip, type PrintStripHandle } from './print-strip';
import type { ResultPagerProps } from './result-pager-props';

/** Stay mounted across jobs. Position keys let a waiting page reveal its own file in place. */
export function ResultPager({
  resultsKey,
  index,
  onPreview,
  onSelect,
  onInteract,
  snap,
  automatic,
  currentImage,
  nextImage,
  children,
}: ResultPagerProps) {
  const pager = useRef<PrintStripHandle>(null);
  const current = useRef({ key: resultsKey, index });
  const requested = useRef<{ index: number; snap: boolean; origin?: string; image?: string }>(undefined);
  const callbacks = useRef<Pick<ResultPagerProps, 'onPreview' | 'onSelect' | 'onInteract'> & { count: number }>(
    undefined,
  );
  useLayoutEffect(() => {
    callbacks.current = { onPreview, onSelect, onInteract, count: children.length };
    return () => {
      callbacks.current = undefined;
    };
  });
  const report = useCallback((key: string, page: number, landed: boolean) => {
    const live = callbacks.current;
    if (!live || key !== current.current.key || page < 0 || page >= live.count) return;
    const request = requested.current;
    if (!landed) {
      if (!request?.snap) live.onPreview?.(page);
      return;
    }
    if (request && page !== request.index) return;
    requested.current = undefined;
    current.current.index = page;
    live.onSelect(page);
  }, []);
  const drag = useCallback((key: string) => {
    if (key !== current.current.key) return;
    requested.current = undefined;
    callbacks.current?.onInteract?.();
  }, []);

  useLayoutEffect(() => {
    const newRun = current.current.key !== resultsKey;
    const request = requested.current;
    const target = request?.index ?? current.current.index;
    const same = !request || request.snap || (!snap && request.image === nextImage && request.origin === currentImage);
    if (!newRun && index === target && same) return;
    const command = { index, snap: newRun || snap, origin: currentImage, image: nextImage };
    requested.current = command;
    if (newRun || snap) {
      // The viewer or Reduce Motion already moved this page. Never replay
      // the same turn when the overlay goes away before the landing callback.
      current.current = { key: resultsKey, index };
      pager.current?.setPageWithoutAnimation(index);
    } else {
      const match = !request && relatedPrints(currentImage, nextImage, automatic);
      if (match) {
        void match.then((related) => {
          // A pan, new job, replacement of this slot or another selection wins.
          if (callbacks.current && requested.current === command) pager.current?.setPage(index, related);
        });
      } else pager.current?.setPage(index);
    }
  }, [resultsKey, index, snap, currentImage, nextImage, automatic]);

  return (
    <PrintStrip
      ref={pager}
      initialPage={index}
      resultsKey={resultsKey}
      automatic={automatic}
      reduced={snap}
      onPage={report}
      onDrag={drag}
    >
      {children}
    </PrintStrip>
  );
}
