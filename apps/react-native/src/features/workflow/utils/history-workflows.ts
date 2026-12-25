import type { Server } from '@/features/server/types';
import type { WorkflowAsset, WorkflowBinding } from '@/features/workflow/types';

export interface HistoryRow {
  asset: WorkflowAsset;
  bindings: readonly WorkflowBinding[];
  servers: string[];
  lastUsed?: Date;
}

interface HistorySource {
  assets: readonly WorkflowAsset[];
  bindings: readonly WorkflowBinding[];
}

/** Index by saved IDs. Names can coincide and a workflow can outlive all of its server connections. */
export function historyRows(
  { assets, bindings }: HistorySource,
  servers: readonly Pick<Server, 'id' | 'name'>[],
): HistoryRow[] {
  const names = new Map(servers.map(({ id, name }) => [id, name]));
  const byAsset = new Map<string, WorkflowBinding[]>();
  for (const binding of bindings) {
    const own = byAsset.get(binding.assetId);
    if (own) own.push(binding);
    else byAsset.set(binding.assetId, [binding]);
  }
  return assets
    .map((asset) => {
      const own = byAsset.get(asset.id) ?? [];
      const connected = new Map<string, string>();
      let recent = 0;
      for (const binding of own) {
        const name = names.get(binding.serverId);
        if (name) connected.set(binding.serverId, name);
        const date = binding.lastUsed && Date.parse(binding.lastUsed);
        if (date && date > recent) recent = date;
      }
      return {
        asset,
        bindings: own,
        servers: Array.from(connected.values()),
        lastUsed: recent ? new Date(recent) : undefined,
      };
    })
    .sort(
      (a, b) =>
        (b.lastUsed?.getTime() ?? 0) - (a.lastUsed?.getTime() ?? 0) ||
        (Date.parse(b.asset.updatedAt) || 0) - (Date.parse(a.asset.updatedAt) || 0),
    );
}

export function searchHistory(rows: HistoryRow[], query: string) {
  const needle = query.trim().toLowerCase();
  return needle ? rows.filter(({ asset }) => asset.name.toLowerCase().includes(needle)) : rows;
}

/** Reordering unrelated rows is harmless. A replacement graph or a new connection needs fresh consent. */
export function historyRemovalIsCurrent(row: HistoryRow, { assets, bindings }: HistorySource) {
  if (!assets.includes(row.asset)) return false;
  const current = bindings.filter((binding) => binding.assetId === row.asset.id);
  return current.length === row.bindings.length && row.bindings.every((binding) => current.includes(binding));
}

export function historyConnectionNames(names: string[]) {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts].map(([name, count]) => (count > 1 ? name + ' × ' + count : name)).join(', ');
}

/** Stable within a search. Two copies can share the same title, source and clock minute. */
export function historyOrdinals(assets: readonly WorkflowAsset[]) {
  const names = new Map<string, string[]>();
  for (const { id, name } of assets) {
    const base = name.trim().toLocaleLowerCase();
    const ids = names.get(base) ?? [];
    ids.push(id);
    names.set(base, ids);
  }
  const result = new Map<string, string>();
  for (const ids of names.values()) {
    if (ids.length > 1) ids.forEach((id, index) => result.set(id, `${index + 1} of ${ids.length}`));
  }
  return result;
}

/** Never silently shrink a multi-selection or import different data after a refresh. */
export function checkHistoryPicks(available: readonly WorkflowAsset[], selected: readonly WorkflowAsset[]) {
  const current = new Set(available);
  return selected.filter((row) => current.has(row));
}
