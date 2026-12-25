import type { Server } from '@/features/server/types';
import { formatClock, formatDateTime } from '@/utils/format';

/** Where the server page's last workflow listing got to. */
export type WorkflowSyncState = 'checking' | 'ready' | 'unsupported' | 'error';

/**
 * What the server page shows around its workflow list, from one place so no two states contradict each other:
 * a failed read is never shown next to "No workflows on this server", and a server that can't list its files
 * (no endpoint) or didn't answer never claims to be empty.
 */
export function serverWorkflowView({
  syncState,
  status,
  cached,
}: {
  syncState: WorkflowSyncState;
  status: Server['status'] | undefined;
  /** Workflows saved on this device for the server, before search and filters. */
  cached: number;
}) {
  // Unreachable is not empty: the server can't say what it holds.
  const unreachable = syncState === 'error' && status !== 'online';
  return {
    unreachable,
    /** The notice above a cached list when the server answers but its listing failed. */
    readFailedNotice: syncState === 'error' && !unreachable && cached > 0,
    /** With nothing cached (and no search or filter), the one state the empty page explains. */
    empty: unreachable
      ? ('unreachable' as const)
      : syncState === 'error'
        ? ('read-failed' as const)
        : syncState === 'checking'
          ? ('checking' as const)
          : syncState === 'unsupported'
            ? ('unsupported' as const)
            : ('empty' as const),
    /** The context line under the bar: an offline server whose saved workflows stay listed (decision Q5). */
    offlineContext: status === 'offline' && cached > 0,
  };
}

/**
 * "Offline · last synced 14:30", with the day once it isn't today ("Offline · last synced Yesterday 9:05",
 * "Oct 3, 14:30"). Only a complete listing records a sync time, so a partial one never vouches for the list;
 * with none recorded the line says "Offline".
 */
export function offlineContextLine(lastSync: string | undefined, now = new Date()): string {
  const at = lastSync ? new Date(lastSync) : undefined;
  if (!at || isNaN(at.getTime())) return 'Offline';
  const sameDay = at.toDateString() === now.toDateString();
  return `Offline · last synced ${sameDay ? formatClock(at) : formatDateTime(at, now)}`;
}
