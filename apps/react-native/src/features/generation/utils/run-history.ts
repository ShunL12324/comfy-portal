import { runKeyFor } from './job-identity';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { mediaTime } from '@/features/gallery/utils/media-time';
import { designTokens as t } from '@/constants/design-tokens';

export type HistoryItem = {
  assetId?: string;
  url: string;
  kind: MediaAsset['kind'];
  timestamp?: number;
  ordinal: number;
};

export type HistoryRun = {
  key: string;
  timestamp?: number;
  items: HistoryItem[];
  ids: string[];
  legacy: boolean;
};

export const COLUMNS = 3;
export const GAP = t.gallery.gap;
export const MIN_HEADING_HEIGHT = t.height.touch + GAP;
export const GRID_TOP = t.layout.inset - GAP;

/** A snapshot can be shared by many jobs. A destination and its prompt ID identify a run.
 * Keep older files without prompt IDs in one clearly labelled history section. */
export function historyRuns(assets: readonly MediaAsset[]): HistoryRun[] {
  const groups = new Map<string, HistoryRun>();
  for (const asset of assets) {
    if (!asset.path || !asset.metadata) continue;
    const { promptId } = asset.metadata;
    const key = promptId ? 'run:' + runKeyFor(promptId, asset.metadata.destination) : 'earlier';
    const timestamp = mediaTime(asset.metadata.timestamp);
    let run = groups.get(key);
    if (!run) {
      run = { key, timestamp, items: [], ids: [], legacy: !promptId };
      groups.set(key, run);
    }
    if ((timestamp ?? 0) > (run.timestamp ?? 0)) run.timestamp = timestamp;
    run.items.push({ assetId: asset.id, url: asset.path, kind: asset.kind, timestamp, ordinal: 0 });
  }
  const runs = [...groups.values()].sort(
    (a, b) => Number(a.legacy) - Number(b.legacy) || (b.timestamp ?? 0) - (a.timestamp ?? 0),
  );
  let ordinal = 0;
  for (const run of runs) {
    // The saver commits sequentially in server output order. Keep that order when opening a past run.
    if (!run.legacy) run.items.sort((a, b) => (a.timestamp ?? 0) - (b.timestamp ?? 0));
    for (const item of run.items) {
      run.ids.push(item.url);
      item.ordinal = ++ordinal;
    }
  }
  return runs;
}

export type HistoryRow = {
  run: HistoryRun;
  /** Shared by every row of the run. Addresses can be reused across outputs. */
  keys: string[];
  start: number;
};

// The first row's heading can wrap independently for each run. FlatList
// measures the actual cell heights, including that heading and the tile gap.
export function historyRows(runs: readonly HistoryRun[]): HistoryRow[] {
  const rows: HistoryRow[] = [];
  for (const run of runs) {
    const keys = run.items.map((item) => item.assetId || item.url);
    for (let start = 0; start < keys.length; start += COLUMNS) {
      rows.push({ run, keys, start });
    }
  }
  return rows;
}
