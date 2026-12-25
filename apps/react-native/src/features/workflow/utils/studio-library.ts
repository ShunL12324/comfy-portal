import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { belongsToServer } from '@/features/generation/utils/job-identity';
import type { Server } from '@/features/server/types';
import type { WorkflowRecord } from '../types';
import { workflowSourceNotice } from './workflow-source';

export interface LibraryEntry {
  record: WorkflowRecord;
  cover?: string;
  detail?: string;
  label: string;
  pinned: boolean;
  lastOpened: boolean;
}

export interface LibraryRow {
  id: string;
  first: LibraryEntry;
  second?: LibraryEntry;
  kind: 'compact' | 'featured' | 'pair';
  divider?: boolean;
}

const compareName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;

/** The media index is newest first. No per-cell subscriptions or scans of the gallery. */
export function libraryCovers(
  records: readonly WorkflowRecord[],
  media: readonly MediaAsset[],
  server: Pick<Server, 'id' | 'tokenSlot'>,
  failures: ReadonlySet<string>,
) {
  const covers = new Map<string, string>();
  const missing = new Set<string>();
  for (const record of records) {
    if (record.thumbnail && !failures.has(record.thumbnail)) covers.set(record.id, record.thumbnail);
    else missing.add(record.id);
  }
  if (!missing.size) return covers;
  for (const asset of media) {
    if (!missing.has(asset.workflowId) || asset.kind !== 'image' || !asset.path || failures.has(asset.path)) continue;
    if (!belongsToServer({ serverId: asset.serverId, destination: asset.metadata.destination }, server)) continue;
    if (
      asset.metadata.producedBy?.workflowBindingId &&
      asset.metadata.producedBy.workflowBindingId !== asset.workflowId
    )
      continue;
    covers.set(asset.workflowId, asset.path);
    missing.delete(asset.workflowId);
    if (!missing.size) break;
  }
  return covers;
}

export function libraryRows(
  records: readonly WorkflowRecord[],
  covers: ReadonlyMap<string, string>,
  {
    query,
    source,
    search,
    pinned,
    recent,
  }: { query: string; source: string; search: boolean; pinned: readonly string[]; recent?: string },
): LibraryRow[] {
  const pinOrder = new Map(pinned.map((id, index) => [id, index]));
  const needle = query.trim().toLowerCase();

  const items: LibraryEntry[] = [];
  // A duplicate's qualifier must stay attached to the same binding when filtered or pinned.
  const names = new Map<string, number>();
  const perOrigin = new Map<string, number>();
  const key = (record: WorkflowRecord) => record.name.trim().toLowerCase();
  const origin = (record: WorkflowRecord) => (record.addMethod === 'server-sync' ? 'Server' : 'Imported');
  for (const record of records) {
    const name = key(record);
    const group = origin(record) + ':' + name;
    names.set(name, (names.get(name) ?? 0) + 1);
    perOrigin.set(group, (perOrigin.get(group) ?? 0) + 1);
  }
  const ordinals = new Map<string, number>();
  for (const record of records) {
    const name = key(record);
    const from = origin(record);
    const group = from + ':' + name;
    const ordinal = (ordinals.get(group) ?? 0) + 1;
    ordinals.set(group, ordinal);
    if (search && (!name.includes(needle) || (source !== 'all' && from.toLowerCase() !== source))) continue;
    const extra = names.get(name)! > 1 ? from + (perOrigin.get(group)! > 1 ? ' · ' + ordinal : '') : '';
    const detail = [extra, workflowSourceNotice(record)].filter(Boolean).join(' · ');
    const label = extra ? record.name + ', ' + extra : record.name;
    items.push({
      record,
      cover: covers.get(record.id),
      detail,
      label,
      pinned: pinOrder.has(record.id),
      lastOpened: record.id === recent,
    });
  }
  if (search) {
    return items
      .sort((a, b) => compareName(a.record.name, b.record.name))
      .map((first, index) => ({ kind: 'compact', id: first.record.id, first, divider: index > 0 }));
  }
  // Promote the last opened binding, then the pins in their original order. The first
  // available binding fills an empty lead slot without acquiring a "Last opened" label.
  const rows: LibraryRow[] = [];
  const byId = new Map(items.map((item) => [item.record.id, item]));
  const ordered: LibraryEntry[] = [];
  for (const id of [recent, ...pinned]) {
    if (!id) continue;
    const item = byId.get(id);
    if (item) {
      ordered.push(item);
      byId.delete(id);
    }
  }
  ordered.push(...byId.values());
  const [first] = ordered;
  if (first) rows.push({ id: first.record.id, kind: 'featured', first });
  for (let i = 1; i < ordered.length; i += 2) {
    rows.push({ id: ordered[i].record.id, kind: 'pair', first: ordered[i], second: ordered[i + 1] });
  }
  return rows;
}
