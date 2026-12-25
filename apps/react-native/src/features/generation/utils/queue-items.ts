import type { QueueItem, QueueResponse, StopSupport } from '@/services/comfy-client';
import { belongsToServer, type JobDestination } from './job-identity';
import type { PendingJob } from '../stores/pending-jobs-store';
import type { Server } from '@/features/server/types';
import { formatCount } from '@/utils/format';

export interface ParsedQueueItem {
  promptId: string;
  isRunning: boolean;
  /** Queued by this install: its socket clientId carries the install id. */
  isOwn: boolean;
}

/** The clientId prefix every socket of this install uses (`ComfyClient.rotateClientId`). */
export function ownClientPrefix(installId: string) {
  return `comfy-portal-${installId}-`;
}

function queuedBy(item: QueueItem): string | undefined {
  const clientId = item[3]?.client_id;
  return typeof clientId === 'string' ? clientId : undefined;
}

export function parseQueueItems(data: QueueResponse, installId: string): ParsedQueueItem[] {
  const prefix = ownClientPrefix(installId);
  const parse = (item: QueueItem, isRunning: boolean): ParsedQueueItem => ({
    promptId: item[1],
    isRunning,
    isOwn: !!installId && !!queuedBy(item)?.startsWith(prefix),
  });
  return [
    ...data.queue_running.map((item) => parse(item, true)),
    ...data.queue_pending.map((item) => parse(item, false)),
  ];
}

/** Jobs on the server, running and waiting: the count beside Generate, the same rows the Queue sheet lists. */
export function queueCount(data: QueueResponse): number {
  return data.queue_running.length + data.queue_pending.length;
}

/**
 * What the Queue sheet can truthfully say: nothing until `/queue` answers, "empty"
 * only when it answered empty, a first fetch that failed apart from a refresh that failed over cached rows.
 */
export type QueueView =
  | { kind: 'loading' }
  | { kind: 'unreachable'; cause: string }
  | { kind: 'empty' | 'items'; refreshFailed?: { cause: string; receivedAt: number } };

export function queueView({
  receivedAt,
  error,
  items,
}: {
  /** When `/queue` last answered, or undefined when it never has since the sheet opened. */
  receivedAt?: number;
  error?: string;
  items: ParsedQueueItem[];
}): QueueView {
  if (receivedAt === undefined) return error ? { kind: 'unreachable', cause: error } : { kind: 'loading' };
  const kind = items.length === 0 ? 'empty' : 'items';
  return error ? { kind, refreshFailed: { cause: error, receivedAt } } : { kind };
}

/** This device's jobs: the ones "Cancel this device's jobs" reaches. */
export function ownJobs(items: ParsedQueueItem[]) {
  const own = items.filter((item) => item.isOwn);
  return {
    running: own.some((item) => item.isRunning),
    runningId: own.find((item) => item.isRunning)?.promptId,
    pendingIds: own.filter((item) => !item.isRunning).map((item) => item.promptId),
    count: own.length,
    others: items.length - own.length,
  };
}

/**
 * What a Queue row may do. Another client's job, or one whose owner is unknown, is
 * read-only. This device's running job stops by its id, or stays with the reason when the server can't
 * stop just that job; a waiting one is removed by its id.
 */
export type QueueRowAction =
  { kind: 'none'; note: string } | { kind: 'remove' } | { kind: 'stop' } | { kind: 'stop-unavailable'; reason: string };

export function queueRowAction(item: ParsedQueueItem, stop: StopSupport | undefined): QueueRowAction {
  if (!item.isOwn) return { kind: 'none', note: 'Other client' };
  if (!item.isRunning) return { kind: 'remove' };
  if (stop?.ok) return { kind: 'stop' };
  return { kind: 'stop-unavailable', reason: stop ? stop.reason : 'Checking whether this server can stop one job' };
}

/** Whether "Cancel this device's jobs" has anything it can reach. */
export function canCancelOwnJobs(own: ReturnType<typeof ownJobs>, stop: StopSupport | undefined): boolean {
  return own.pendingIds.length > 0 || (own.running && !!stop?.ok);
}

/** Why `/queue` gave nothing, in words: the server answered with an error, or nothing answered at all. */
export function queueFailureCause(cause: unknown, server?: Pick<Server, 'host' | 'port'>): string {
  const status = (cause instanceof Error ? cause.message : '').match(/HTTP (\d+)/)?.[1];
  if (status) return `The server answered the queue request with HTTP ${status}`;
  return server ? `No answer from ${server.host}:${server.port}` : 'No server is selected for this workflow';
}

/** The confirm for "Cancel this device's jobs": the count it reaches and what it leaves. */
export function cancelOwnJobsDescription(own: ReturnType<typeof ownJobs>, stop?: StopSupport): string {
  const stopsRunning = own.running && !!stop?.ok;
  const reached = stopsRunning ? own.count : own.pendingIds.length;
  const jobs = formatCount(reached, 'job');
  const reach = stopsRunning
    ? `This cancels ${jobs} this device queued, including the running one.`
    : `This removes ${jobs} this device queued.`;
  const why = stop && !stop.ok ? ` ${stop.reason}.` : '';
  const keeps = own.running && !stopsRunning ? ` Its running job keeps running.${why}` : '';
  const left =
    own.others > 0
      ? `${formatCount(own.others, 'job')} from other clients ${own.others === 1 ? 'stays' : 'stay'} in the queue.`
      : "Other clients' jobs are not affected.";
  return `${reach}${keeps} ${left}`;
}

/** The library counts all workflows on this destination. An absent, cancelled
 * job can still be checking for late outputs without being a visible queue item. */
export function visiblePendingJobs(jobs: readonly PendingJob[], server?: Pick<Server, 'id' | 'tokenSlot'>) {
  return jobs.filter((job) => belongsToServer(job, server) && typeof job.queueRemoval !== 'object');
}

/** The server reports prompt IDs. Only this install can associate one with a saved workflow. */
export function queueJobTitle(
  item: ParsedQueueItem,
  server: Pick<Server, 'id' | 'tokenSlot'> | undefined,
  jobs: readonly (JobDestination & { serverId: string; promptId: string; workflowId: string })[],
  workflows: readonly { id: string; name: string }[],
): string {
  if (!item.isOwn) return 'Other client';
  const job = jobs.find((entry) => belongsToServer(entry, server) && entry.promptId === item.promptId);
  return (job && workflows.find((entry) => entry.id === job.workflowId)?.name) || 'This device';
}
