import { mediaStorage, useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { dropWorkflowSnapshots } from '@/features/gallery/services/workflow-snapshots';

/** Shared by the native and web image-storage: index lookups and removal. */

/** An output of `promptId` already in the gallery, so recovery never saves it twice. */
export function findSavedOutput({
  serverId,
  promptId,
  sourceId,
  destination,
  mediaUrl,
}: {
  serverId: string;
  promptId?: string;
  destination?: string;
  sourceId?: string;
  mediaUrl: string;
}): MediaAsset | undefined {
  if (!promptId) return undefined;
  return useMediaStore
    .getState()
    .assets.find(
      (item) =>
        item.serverId === serverId &&
        item.metadata.promptId === promptId &&
        item.metadata.destination === destination &&
        (sourceId ? item.metadata.sourceId === sourceId : item.metadata.originalUrl === mediaUrl),
    );
}

/**
 * Freeze the index entries before touching files. A web URL may represent several
 * runs. Never turn a missing (id, path) pair into a removal by path alone.
 * A native file and its still can be removed only with their last reference.
 */
export function planMediaDeletion(paths: readonly string[], assetIds?: readonly string[]) {
  const requests = new Map<string, { ids: Set<string>; entries: MediaAsset[] }>();
  paths.forEach((path, index) => {
    const request = requests.get(path) ?? { ids: new Set<string>(), entries: [] };
    const id = assetIds?.[index];
    if (id) request.ids.add(id);
    requests.set(path, request);
  });
  for (const asset of useMediaStore.getState().assets) requests.get(asset.path)?.entries.push(asset);

  const entries: MediaAsset[] = [];
  const files: string[] = [];
  const ambiguous: string[] = [];
  for (const [path, request] of requests) {
    if (!assetIds) {
      if (request.entries.length > 1) {
        ambiguous.push(path);
        continue;
      }
      // Legacy callers may still know only a local path, including an unindexed file.
      entries.push(...request.entries);
      files.push(path);
      continue;
    }
    // Pre-index records without a stable id can be targeted by their unique path only.
    if (request.entries.length > 1 && request.ids.has(path) && request.entries.some((entry) => !entry.id)) {
      ambiguous.push(path);
      continue;
    }
    const matches = request.entries.filter((asset) => request.ids.has(asset.id || asset.path));
    if (!matches.length) continue;
    entries.push(...matches);
    if (matches.length === request.entries.length) files.push(path);
  }
  return { entries, files, ambiguous };
}

/**
 * Remove the exact entries in one update and one index write, then the workflow
 * snapshots nothing references any more. Snapshots go only after the index is
 * durable, so no persisted entry ever points at a deleted snapshot.
 */
export async function removeFromIndex(entries: readonly MediaAsset[]) {
  if (!entries.length) return;
  const gone = new Set(entries);
  const removedKeys = entries.flatMap((asset) => (asset.metadata.workflowKey ? [asset.metadata.workflowKey] : []));
  useMediaStore.setState(({ assets }) => ({ assets: assets.filter((asset) => !gone.has(asset)) }));
  await mediaStorage.flush();
  if (!removedKeys.length) return;
  const stillUsed = new Set(
    useMediaStore
      .getState()
      .assets.map((asset) => asset.metadata.workflowKey)
      .filter((key): key is string => !!key),
  );
  try {
    await dropWorkflowSnapshots(removedKeys, stillUsed);
  } catch (error) {
    // A leftover snapshot only costs space; the entries are already gone.
    console.warn('failed to drop unused workflow snapshots', error);
  }
}
