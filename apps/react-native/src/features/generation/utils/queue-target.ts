import type { MediaAsset } from '@/features/gallery/stores/media-store';
import type { Server } from '@/features/server/types';
import type { PendingJob } from '../stores/pending-jobs-store';
import { belongsToServer, matchesJob } from './job-identity';
import { historyRuns } from './run-history';
import { mediaTime } from '@/features/gallery/utils/media-time';

/** Only hand off an identity, never the mutable queue item, prompt or workflow. */
export type QueueTarget = {
  serverId: string;
  workflowId: string;
  promptId: string;
  destination?: string;
  queuedAt?: number;
  assetId?: string;
  reuseAssetId?: string;
};
export function targetFor(job: PendingJob): QueueTarget {
  const { serverId, workflowId, promptId, destination, queuedAt, reuseAssetId } = job;
  return { serverId, workflowId, promptId, destination, queuedAt, reuseAssetId };
}

/** Links carry only a local file ID or the immutable pending receipt. Every
 * incoming parameter, including one from another app, is rechecked locally. */
export function queueRoute(target: QueueTarget) {
  const { serverId, workflowId, assetId, queuedAt, promptId } = target;
  return {
    pathname: '/workflow/[serverId]/run/[workflowId]' as const,
    params: {
      serverId,
      workflowId,
      ...(!assetId && target.reuseAssetId ? { reuseAssetId: target.reuseAssetId } : {}),
      ...(assetId ? { queueAsset: assetId } : { queuePrompt: promptId, queueAt: String(queuedAt) }),
    },
  };
}

export function queuedRun(target: QueueTarget, jobs: readonly PendingJob[], assets: readonly MediaAsset[]) {
  const pending = jobs.find(
    (job) =>
      matchesJob(job, target.serverId, target.promptId, target.destination) && job.workflowId === target.workflowId,
  );
  // The same server can reuse an old prompt ID. A receipt with a different
  // creation time must not resolve to the replacement job.
  if (!target.promptId || (pending && target.queuedAt !== undefined && pending.queuedAt !== target.queuedAt)) return;
  const files = assets.filter(
    (asset) =>
      asset.path &&
      asset.workflowId === target.workflowId &&
      asset.serverId === target.serverId &&
      asset.metadata?.promptId === target.promptId &&
      asset.metadata.destination === target.destination &&
      (!target.queuedAt || (mediaTime(asset.metadata.timestamp) ?? 0) >= target.queuedAt),
  );
  if (target.assetId && !files.some((file) => file.id === target.assetId)) return;
  const run = historyRuns(files)[0];
  if (!run && (!pending || pending.queueRemoval)) return;
  return { pending, run };
}

export function queueLink(
  server: Server,
  workflowId: string,
  link: { queueAsset?: string; queuePrompt?: string; queueAt?: string },
  jobs: readonly PendingJob[],
  assets: readonly MediaAsset[],
): QueueTarget | undefined {
  const { queueAsset, queuePrompt, queueAt } = link;
  if (queueAsset) {
    const asset = assets.find(
      (item) =>
        item.id === queueAsset &&
        item.workflowId === workflowId &&
        belongsToServer({ serverId: item.serverId, destination: item.metadata?.destination }, server),
    );
    if (!asset?.metadata?.promptId) return;
    return {
      serverId: server.id,
      workflowId,
      promptId: asset.metadata.promptId,
      destination: server.tokenSlot,
      assetId: asset.id,
    };
  }
  if (!queuePrompt || !queueAt) return;
  const pending = jobs.find(
    (job) =>
      belongsToServer(job, server) &&
      job.workflowId === workflowId &&
      job.promptId === queuePrompt &&
      String(job.queuedAt) === queueAt &&
      !job.queueRemoval,
  );
  if (pending) return targetFor(pending);
}

export interface QueueReceipt {
  target: QueueTarget;
  asset?: MediaAsset;
  saved: number;
  transfer?: PendingJob;
  time: number;
}
/** The last eight local runs for this address, including a partial download.
 * Use local identities, not filenames, client names or prompt text. */
export function recentReceipts(
  server: Server,
  jobs: readonly PendingJob[],
  assets: readonly MediaAsset[],
  active: ReadonlySet<string>,
) {
  const recent = new Map<string, QueueReceipt>();
  for (const asset of assets) {
    const promptId = asset.metadata?.promptId;
    if (
      !asset.path ||
      !promptId ||
      active.has(promptId) ||
      asset.serverId !== server.id ||
      asset.metadata.destination !== server.tokenSlot
    )
      continue;
    const key = JSON.stringify([asset.workflowId, promptId]);
    const time = mediaTime(asset.metadata.timestamp) ?? 0;
    const before = recent.get(key);
    if (before && before.time > time) {
      before.saved++;
      continue;
    }
    recent.set(key, {
      asset,
      target: {
        serverId: server.id,
        workflowId: asset.workflowId,
        promptId,
        assetId: asset.id,
        destination: server.tokenSlot,
      },
      time,
      saved: (before?.saved ?? 0) + 1,
    });
  }
  for (const job of jobs) {
    if (!belongsToServer(job, server) || job.queueRemoval || active.has(job.promptId)) continue;
    const key = JSON.stringify([job.workflowId, job.promptId]);
    const before = recent.get(key);
    recent.set(key, { target: targetFor(job), time: job.queuedAt, saved: 0, ...before, transfer: job });
  }
  return [...recent.values()].sort((a, b) => b.time - a.time).slice(0, 8);
}
