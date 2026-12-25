import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import type { Server } from '@/features/server/types';
import { type PendingJob, usePendingJobsStore } from '../stores/pending-jobs-store';
import { belongsToServer } from '../utils/job-identity';
import { finalizeJob, reconcileAll } from './job-recovery';

/** This action can never submit. Resume the pending pass, which deduplicates the
 * files already in the media index and preserves the original prompt and seeds. */
export async function retryDownload(server: Server, job: PendingJob) {
  const connection = () =>
    sameConnection(
      server,
      useServersStore.getState().servers.find((s) => s.id === server.id),
    );
  const pending = () => usePendingJobsStore.getState().jobs.includes(job);
  if (!belongsToServer(job, server) || !connection() || !pending() || job.queueRemoval) return 'changed';
  try {
    await finalizeJob(job, { joinInFlight: true });
  } catch {
    if (!connection()) return 'changed';
    void reconcileAll();
    return 'failed';
  }
  if (!connection()) return 'changed';
  return pending() ? 'checking' : 'done';
}
