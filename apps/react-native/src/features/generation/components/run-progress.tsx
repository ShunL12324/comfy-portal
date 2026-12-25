import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { designTokens as t } from '@/constants/design-tokens';
import { Workflow } from '@/constants/icons';
import { useGenerationQueue, useGenerationStatus } from '@/features/generation/context/generation-context';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { matchesJob } from '../utils/job-identity';
import type { QueueTarget } from '../utils/queue-target';
import { View } from 'react-native';
import { PendingJob } from './media-preview/result-placeholder';
import { RunTask } from './run-task';

export function RunProgress({ target, name, onQueue }: { target?: QueueTarget; name: string; onQueue: () => void }) {
  const c = useDesign();
  const { activePromptId, status } = useGenerationStatus();
  const { submitting } = useGenerationQueue();
  const snapshot = usePendingJobsStore(
    (state) =>
      target &&
      state.jobs.find(
        (job) =>
          matchesJob(job, target.serverId, target.promptId, target.destination) &&
          job.workflowId === target.workflowId &&
          (target.queuedAt === undefined || target.queuedAt === job.queuedAt),
      )?.workflowSnapshot,
  );
  const sampler = Object.values(snapshot ?? {}).find(
    (n) => typeof n.inputs.seed === 'number' || typeof n.inputs.noise_seed === 'number',
  );
  const seed = sampler?.inputs.seed ?? sampler?.inputs.noise_seed;
  return (
    <View testID="run-progress" style={{ gap: t.layout.field }}>
      {!target && submitting ? (
        <View
          style={{
            minHeight: t.height.touch,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: t.layout.related,
          }}
        >
          <RotatingSpinner size="sm" />
          <Copy>Submitting</Copy>
        </View>
      ) : target && (activePromptId !== target.promptId || status === 'idle') ? (
        <PendingJob key={target.promptId} id={target.promptId} onPress={onQueue} remote />
      ) : (
        <RunTask resultsVisible={false} onPress={onQueue} single />
      )}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
        <Workflow size={t.icon.medium} color={c.muted} />
        <Copy muted size="label" style={{ flex: 1 }} numberOfLines={1}>
          {name}
        </Copy>
        {typeof seed === 'number' && (
          <Copy muted size="label" style={{ fontVariant: ['tabular-nums'] }}>
            Seed {seed}
          </Copy>
        )}
      </View>
    </View>
  );
}
