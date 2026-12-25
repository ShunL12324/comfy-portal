import type { MediaProvenance } from '@/features/gallery/stores/media-store';
import { matchesJob, type JobDestination } from '@/features/generation/utils/job-identity';
import { createDurableStorage } from '@/services/durable-storage';
import type { Workflow } from '@/features/workflow/types';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/**
 * A generation that has been handed to a ComfyUI server but whose outputs
 * have not been saved locally yet.
 *
 * This registry is persisted because the WebSocket is only an optimisation:
 * the server buffers nothing for a disconnected client, so a completion that
 * lands while the app is backgrounded, killed, or off-network is lost unless
 * we can go back and ask about it over HTTP. An entry stays here until its
 * media is on disk (or the job is known to have failed).
 */
export interface PendingJob extends JobDestination {
  producedBy?: MediaProvenance;
  promptId: string;
  serverId: string;
  workflowId: string;
  queuedAt: number;
  /** If submitted from a saved work, never reopen this pending task over an unrelated draft. */
  reuseAssetId?: string;
  /** The server acknowledged a delete request. A racing completion may still have outputs. */
  queueRemoval?: 'requested' | { absentAt: number };
  workflowSnapshot?: Workflow;
}

interface PendingJobsState {
  jobs: PendingJob[];
  addJob: (job: PendingJob) => void;
  updateQueueRemovals: (changes: ReadonlyMap<PendingJob, PendingJob['queueRemoval']>) => void;
  removeJob: (serverId: string, promptId: string, destination?: string) => void;
  /** Correct the id in place when the server assigns one we didn't pick. */
  replaceJobId: (serverId: string, oldPromptId: string, newPromptId: string, destination?: string) => void;
}

export const pendingJobStorage = createDurableStorage(AsyncStorage);

export const usePendingJobsStore = create<PendingJobsState>()(
  persist(
    (set) => ({
      jobs: [],

      addJob: (job) =>
        set((state) => ({
          jobs: [
            ...state.jobs.filter((j) => !matchesJob(j, job.serverId, job.promptId, job.destination)),
            {
              ...job,
              workflowSnapshot: job.workflowSnapshot ? JSON.parse(JSON.stringify(job.workflowSnapshot)) : undefined,
            },
          ],
        })),

      // A late reply must not mutate a newer entry that reused this prompt ID.
      updateQueueRemovals: (changes) =>
        set((state) => ({
          jobs: state.jobs.map((job) => (changes.has(job) ? { ...job, queueRemoval: changes.get(job) } : job)),
        })),

      removeJob: (serverId, promptId, destination) =>
        set((state) => ({
          jobs: state.jobs.filter((j) => !matchesJob(j, serverId, promptId, destination)),
        })),

      replaceJobId: (serverId, oldPromptId, newPromptId, destination) =>
        set((state) => ({
          jobs: !state.jobs.some((j) => matchesJob(j, serverId, oldPromptId, destination))
            ? state.jobs
            : state.jobs
                .filter((j) => oldPromptId === newPromptId || !matchesJob(j, serverId, newPromptId, destination))
                .map((j) => (matchesJob(j, serverId, oldPromptId, destination) ? { ...j, promptId: newPromptId } : j)),
        })),
    }),
    {
      name: 'pending-jobs-storage',
      storage: createJSONStorage(() => pendingJobStorage),
    },
  ),
);

/** Read pending jobs outside of React. */
export function getPendingJobs(serverId?: string) {
  const { jobs } = usePendingJobsStore.getState();
  return serverId ? jobs.filter((j) => j.serverId === serverId) : jobs;
}
