import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { mediaTime } from '@/features/gallery/utils/media-time';
import { filterSavedResults, type SavedResults } from './run-results';
import type { HistoryRun } from './run-history';
import { runKeyFor } from './job-identity';

export type ResultScope = { serverId?: string; workflowId?: string } & Pick<SavedResults, 'resultsKey' | 'assetIds'>;

function sameRun(asset: MediaAsset, scope?: ResultScope) {
  if (!scope) return true;
  if (scope.serverId && asset.serverId && scope.serverId !== asset.serverId) return false;
  if (scope.workflowId && asset.workflowId && scope.workflowId !== asset.workflowId) return false;
  const prompt = asset.metadata?.promptId;
  // Original local files can predate job metadata. Never adopt a legacy
  // remote URL in place of a known prompt on another server.
  if (!prompt) return scope.resultsKey === 'earlier' || !scope.resultsKey || !/^https?:\/\//i.test(asset.path);
  const key = runKeyFor(prompt, asset.metadata.destination);
  return scope.resultsKey === key;
}

/** Only index paths on this screen. A URL can belong to several jobs, even on one server. */
export function indexResults(needed: Set<string>, assets: readonly MediaAsset[], scope?: ResultScope) {
  const candidates = new Map<string, MediaAsset[]>();
  if (needed.size) {
    for (const asset of assets) {
      if (!needed.has(asset.path)) continue;
      let matches = candidates.get(asset.path);
      if (!matches) candidates.set(asset.path, (matches = []));
      if (sameRun(asset, scope)) matches.push(asset);
    }
  }
  return (uri: string, assetId?: string) => {
    const matches = candidates.get(uri);
    const asset = assetId
      ? matches?.find((entry) => entry.id === assetId)
      : matches?.length === 1
        ? matches[0]
        : undefined;
    // A missing local index is compatible with an old, standalone file. A
    // missing ID or a known URL with no unique match must never switch owners.
    return { asset, unavailable: !asset && (!!assetId || !!matches) };
  };
}

/**
 * History/Gallery can delete a record while its result is offscreen. Conversely
 * a restored job may save more files without a live generation listener. Only
 * follow additions for a group anchored to the library by ID or a verified
 * prior save of the same prompt, destination, server and workflow.
 */
export function syncIndexedResults(
  before: SavedResults,
  previous: readonly MediaAsset[],
  current: readonly MediaAsset[],
  serverId: string,
  workflowId: string,
): SavedResults {
  if (!before.resultsKey || !before.generatedMedia.length) return before;
  const scope = { serverId, workflowId, resultsKey: before.resultsKey };
  const remaining = new Map(current.map((asset) => [asset.id, asset.path]));
  const lookup = indexResults(new Set(before.generatedMedia), previous, scope);
  const anchored =
    before.assetIds ??
    before.generatedMedia.map((uri) => {
      const saved = lookup(uri).asset;
      return saved?.metadata?.promptId && saved.serverId === serverId && saved.workflowId === workflowId
        ? saved.id
        : undefined;
    });
  const kept = filterSavedResults(
    before.assetIds || !anchored.some(Boolean) ? before : { ...before, assetIds: anchored },
    (uri, id) => {
      const assetId = id ?? lookup(uri).asset?.id;
      return !assetId || remaining.get(assetId) === uri;
    },
  );
  if (!kept.assetIds?.some(Boolean)) return kept;
  const known = new Set(previous.map((asset) => asset.id));
  for (const id of kept.assetIds) if (id) known.add(id);
  const added = current.filter(
    (asset) =>
      !!asset.id &&
      !known.has(asset.id) &&
      asset.serverId === serverId &&
      asset.workflowId === workflowId &&
      !!asset.metadata?.promptId &&
      sameRun(asset, scope),
  );
  if (!added.length) return kept;
  added.sort((a, b) => (mediaTime(a.metadata.timestamp) ?? 0) - (mediaTime(b.metadata.timestamp) ?? 0));
  return {
    resultsKey: kept.resultsKey,
    generatedMedia: [...kept.generatedMedia, ...added.map((asset) => asset.path)],
    assetIds: [...kept.assetIds, ...added.map((asset) => asset.id)],
  };
}

// Queue lookups have already used the current index and filtered out
// files older than this receipt. Do not merge a second time by prompt alone.
export function selectedRun(run: HistoryRun) {
  return {
    // History prefixes section keys. Live callbacks use the underlying job key.
    resultsKey: run.key.startsWith('run:') ? run.key.slice(4) : run.key,
    generatedMedia: run.items.map((item) => item.url),
    assetIds: run.items.map((item) => item.assetId),
  };
}

/** A file can finish saving between rendering the History list and pressing
 * Open run. Refresh only the anchored group, never a replacement at its URL. */
export function historySelection(
  run: HistoryRun,
  assets: readonly MediaAsset[],
  serverId: string,
  workflowId: string,
): SavedResults {
  const selected = selectedRun(run);
  if (run.legacy || !selected.assetIds.some(Boolean)) return selected;
  const refreshed = syncIndexedResults(selected, [], assets, serverId, workflowId);
  // If every tapped ID is gone, show the unavailable notice rather than
  // turning a different record into the user's selection.
  return refreshed.generatedMedia.length ? refreshed : selected;
}
