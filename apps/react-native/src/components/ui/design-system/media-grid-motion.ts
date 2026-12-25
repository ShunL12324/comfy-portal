import { useState } from 'react';
import { I18nManager } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';

/** Initial visual offset inside a fixed, already touchable destination cell. */
export type GridMove = Readonly<{ x: number; y: number; fade: boolean }>;
type MoveFor = (id: string) => GridMove | undefined;
const still: MoveFor = () => undefined;

function compareGrids(before: readonly string[], after: readonly string[], columns: number, pitch: number): MoveFor {
  if (
    !before.length ||
    !after.length ||
    !Number.isInteger(columns) ||
    columns < 1 ||
    !Number.isFinite(pitch) ||
    pitch <= 0
  ) {
    return still;
  }

  const old = new Map<string, number>();
  before.forEach((id, index) => old.set(id, index));
  const moves = new Map<string, GridMove>();
  const direction = I18nManager.isRTL ? -1 : 1;
  after.forEach((id, index) => {
    const from = old.get(id);
    if (from === index) return;
    if (from === undefined) {
      moves.set(id, { x: 0, y: 0, fade: true });
      return;
    }
    const dx = (from % columns) - (index % columns);
    const dy = Math.floor(from / columns) - Math.floor(index / columns);
    // A row wrap must not send a picture diagonally over several unrelated pictures.
    const adjacent = Math.abs(dx) + Math.abs(dy) === 1;
    moves.set(
      id,
      adjacent
        ? { x: direction * dx * pitch, y: dy * pitch, fade: false }
        : { x: 0, y: Math.sign(dy) * t.layout.related, fade: true },
    );
  });
  return moves.size ? (id) => moves.get(id) : still;
}

/**
 * Multi-column FlatList recycles by position. Match media identities instead of animating
 * those rows, and pass moveFor(uri) to SelectionMotion. A resize invalidates both axes.
 * Derive the new snapshot before React commits the cells, including concurrent renders.
 */
export function useMediaGridMotion(ids: readonly string[], columns: number, rowPitch: number): MoveFor {
  const [grid, setGrid] = useState({ ids, columns, rowPitch, moveFor: still });
  if (!Object.is(grid.columns, columns) || !Object.is(grid.rowPitch, rowPitch)) {
    setGrid({ ids, columns, rowPitch, moveFor: still });
  } else if (grid.ids !== ids && (grid.ids.length !== ids.length || ids.some((id, i) => id !== grid.ids[i]))) {
    setGrid({ ids, columns, rowPitch, moveFor: compareGrids(grid.ids, ids, columns, rowPitch) });
  }
  return grid.moveFor;
}
