import { create } from 'zustand';
import type { Server } from '@/features/server/types';
import type { PendingJob } from './pending-jobs-store';
import { visiblePendingJobs } from '../utils/queue-items';
import { phaseVerb, type RunPhase } from '../utils/run-results';

type Identity = Pick<PendingJob, 'serverId' | 'workflowId' | 'promptId' | 'queuedAt' | 'destination'>;
type Phase = Exclude<RunPhase, 'idle'> | 'submitting';
type Activity = Identity & { phase: Phase; percent?: number; owner: object };
type Report = { status: Exclude<RunPhase, 'idle'>; progress: { progress: { value: number; max: number } } };

/** Live socket reports outlive the Run route. Never persist a percentage or
 * infer acceptance just because the durable pre-submit record exists. */
export const useJobActivity = create<readonly Activity[]>(() => []);
export function observeSubmission(identity: () => Identity) {
  const owner = {};
  function report(run?: Report) {
    const phase = run?.status ?? 'submitting';
    const steps = run?.progress.progress;
    const percent =
      phase === 'generating' &&
      steps &&
      Number.isFinite(steps.max) &&
      steps.max > 0 &&
      steps.value >= 0 &&
      steps.value <= steps.max
        ? Math.round((100 * steps.value) / steps.max)
        : undefined;
    const key = identity();
    const list = useJobActivity.getState(),
      i = list.findIndex((x) => x.owner === owner);
    const prev = list[i];
    if (prev && prev.phase === phase && prev.percent === percent && prev.promptId === key.promptId) return;
    const next: Activity = { ...key, phase, percent, owner };
    const updated = list.slice();
    updated[i < 0 ? updated.length : i] = next;
    useJobActivity.setState(updated, true);
  }
  function finish() {
    const jobs = useJobActivity.getState();
    if (jobs.some((x) => x.owner === owner))
      useJobActivity.setState(
        jobs.filter((x) => x.owner !== owner),
        true,
      );
  }
  return { report, finish };
}

export function activityFor(attempt: Identity, live: readonly Activity[]) {
  return live.find(
    (x) =>
      x.serverId === attempt.serverId &&
      x.workflowId === attempt.workflowId &&
      x.queuedAt === attempt.queuedAt &&
      x.promptId === attempt.promptId &&
      x.destination === attempt.destination,
  );
}

/** Prefer an executing request. A restored record has no live status yet,
 * so it offers a queue check instead of claiming it is still generating. */
export function studioTask(
  jobs: readonly PendingJob[],
  server: Pick<Server, 'id' | 'tokenSlot'>,
  live: readonly Activity[],
) {
  let count = 0;
  let chosen: { job: PendingJob; stage?: Activity } | undefined;
  for (const job of visiblePendingJobs(jobs, server)) {
    const stage = activityFor(job, live);
    if (stage?.phase === 'submitting') continue;
    count++;
    const current = chosen?.stage?.phase === 'generating';
    const executing = stage?.phase === 'generating';
    if (!chosen || (!current && executing) || (current === executing && job.queuedAt < chosen.job.queuedAt))
      chosen = { job, stage };
  }
  if (!chosen) return;
  const { job, stage } = chosen;
  const label = stage && stage.phase !== 'submitting' ? phaseVerb(stage.phase) : 'Check queue';
  return { job, count, label, percent: stage?.percent };
}
