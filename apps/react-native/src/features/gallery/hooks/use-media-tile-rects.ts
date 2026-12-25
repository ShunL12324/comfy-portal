import { useCallback, useRef } from 'react';
import type { FlatList, View } from 'react-native';

import type { MediaViewerItem } from '../components/media-viewer';
import { isRectVisible, measureInWindow, type Rect } from '../components/media-viewer/transition-geometry';

/**
 * Tracks where a media grid's tiles are on screen, so the viewer can grow out
 * of the tapped tile and shrink back into the tile of whatever it shows on
 * close. Give `listRef` to the grid's FlatList and `registerTile` to each
 * `MediaTile`, then pass `getOriginRect` to `MediaViewer`.
 */
export function useMediaTileRects<T>() {
  const listRef = useRef<FlatList<T>>(null);
  const tiles = useRef(new Map<string, { view: View }>());

  const registerTile = useCallback((key: string, view: View | null) => {
    if (view) tiles.current.set(key, { view });
    else tiles.current.delete(key);
  }, []);

  /**
   * The tile's frame in window coordinates, or nothing when it is not mostly
   * on screen: recycled, scrolled out of the list, filtered or deleted.
   */
  const getOriginRect = useCallback(async (item: MediaViewerItem): Promise<Rect | undefined> => {
    const key = item.assetId || item.uri;
    const tile = tiles.current.get(key);
    const grid = listRef.current;
    const list = grid?.getNativeScrollRef();
    // The native scroll view is a host view at runtime, though its type is the class component's.
    if (!tile || !grid || !list || !('measureInWindow' in list)) return undefined;
    const [rect, viewport] = await Promise.all([measureInWindow(tile.view), measureInWindow(list)]);
    // A position-keyed cell can already be displaying another image by the time native replies.
    // Check the registration itself, even if the same view was reused for this item again.
    if (tiles.current.get(key) !== tile || listRef.current !== grid || grid.getNativeScrollRef() !== list)
      return undefined;
    return rect && viewport && isRectVisible(rect, viewport) ? rect : undefined;
  }, []);

  return { listRef, registerTile, getOriginRect };
}
