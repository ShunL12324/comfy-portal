import { useCallback, useEffect, useMemo, useReducer } from 'react';

import { EMPTY_SELECTION, isAllSelected, mediaSelectionReducer, toggleAllEvent } from '../utils/media-selection';
import { haptics } from '@/utils/haptics';

/** Selection mode for a media grid whose items are identified by stable asset ids. */
export function useMediaSelection(ids: string[], collection: string[] = ids) {
  const [state, dispatch] = useReducer(mediaSelectionReducer, EMPTY_SELECTION);

  // A filter only changes the visible subset. Forget items when they leave the collection.
  useEffect(() => {
    dispatch({ type: 'retain', ids: collection });
  }, [collection]);

  const begin = useCallback((id?: string) => {
    // A tick confirms the long-press took; web has nothing to tick.
    haptics.selection();
    dispatch({ type: 'begin', id });
  }, []);
  const toggle = useCallback((id: string) => dispatch({ type: 'toggle', id }), []);
  const deselect = useCallback((ids: string[]) => dispatch({ type: 'deselectAll', ids }), []);
  const end = useCallback(() => dispatch({ type: 'end' }), []);
  const allSelected = isAllSelected(state.selected, ids);
  const toggleAll = useCallback(() => dispatch(toggleAllEvent(allSelected, ids)), [allSelected, ids]);
  const selectedSet = useMemo(() => new Set(state.selected), [state.selected]);
  // Stable between selection changes, so a grid's renderItem can depend on it.
  const isSelected = useCallback((id: string) => selectedSet.has(id), [selectedSet]);

  return {
    active: state.active,
    selected: state.selected,
    isSelected,
    allSelected,
    hasVisibleItems: ids.length > 0,
    deselect,
    begin,
    toggle,
    toggleAll,
    end,
  };
}

export type MediaSelection = ReturnType<typeof useMediaSelection>;
