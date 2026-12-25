import { designTokens as t } from '@/constants/design-tokens';
import { filenameOf, workName } from '@/features/generation/utils/result-labels';
import { formatDay, shortId } from '@/utils/format';
import type { MediaAsset } from '../stores/media-store';
import { mediaTime } from './media-time';

export const GALLERY_GAP = t.gallery.gap;
export const DAY_HEIGHT = t.gallery.day;

export function galleryDay(date: Date, now = new Date()) {
  const day = formatDay(date, now);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
  const recent = day !== 'today' && day !== 'yesterday' && date >= start && date < now;
  return recent ? date.toLocaleDateString('en-US', { weekday: 'long' }) : day.charAt(0).toUpperCase() + day.slice(1);
}

export interface GalleryRow {
  heading?: string;
  items: MediaAsset[];
  offset: number;
  length: number;
}

export function matchingWorks(assets: MediaAsset[], query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (!terms[0]) return assets;
  return assets.filter(({ metadata }) => {
    const prompt = workName(metadata.promptId);
    const text = [
      workName(metadata.producedBy?.workflowName),
      workName(metadata.outputNode?.title),
      filenameOf(metadata.sourceId),
      prompt && shortId(prompt),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

/** The store is already newest first. Re-start columns at the local day
 * boundary, without losing identity or allocating a second asset index. */
export function galleryGrid(assets: MediaAsset[], columns: number, tileHeight: number, now = new Date()) {
  const rows: GalleryRow[] = [];
  const positions: string[] = [];
  let group: string | undefined;
  let offset = 0;
  for (const item of assets) {
    const time = mediaTime(item.metadata.timestamp);
    const date = time && time <= 8.64e15 ? new Date(time) : undefined;
    const key = date?.toDateString() ?? '';
    let row = rows[rows.length - 1];
    if (!row || group !== key || row.items.length === columns) {
      const startsDay = group !== key;
      let heading: string | undefined;
      if (startsDay) {
        heading = date ? galleryDay(date, now) : 'Undated';
        // Reserve empty positions at a short row's end. No photo from a
        // different day may move diagonally into that gap on deletion.
        while (positions.length % columns) positions.push('');
        if (rows.length) for (let i = 0; i < columns; i++) positions.push('');
      }
      const length = tileHeight + GALLERY_GAP + (startsDay ? DAY_HEIGHT : 0);
      row = { heading, items: [], offset, length };
      rows.push(row);
      offset += length;
      group = key;
    }
    row.items.push(item);
    positions.push(item.id || item.path);
  }
  return { rows, positions };
}
