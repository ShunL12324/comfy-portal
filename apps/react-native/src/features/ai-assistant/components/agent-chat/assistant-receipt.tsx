import { View } from 'react-native';
import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { activityFor, useJobActivity } from '@/features/generation/stores/job-activity';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { queuedRun } from '@/features/generation/utils/queue-target';
import { phaseVerb } from '@/features/generation/utils/run-results';
import { currentWorkflow } from '@/features/ai-assistant/tools/workflow-target';
import type { AssistantRun } from '@/features/ai-assistant/tools/workflow-review';
import type { WorkflowActions } from './workflow-action';
import { showToast } from '@/utils/toast';

/** A late save can turn a disconnected run into View results. Never infer success
 * or a cancellation from a missing socket or a durable pre-submit entry. */
export function AssistantReceipt({
  actions,
  receipt,
  name,
  connection,
}: {
  actions: WorkflowActions;
  receipt: AssistantRun;
  name: string;
  connection?: string;
}) {
  const c = useDesign();
  const { target, settled } = receipt;
  const active = useJobActivity((live) => target && activityFor(target, live));
  const jobs = usePendingJobsStore((state) => state.jobs);
  const photos = useMediaStore((state) => state.assets);
  const resolved = target && queuedRun(target, jobs, photos);
  const count = resolved?.run?.items.length ?? 0;
  const busy = !settled && (!target || active?.phase === 'submitting');
  const status = busy
    ? 'Submitting'
    : count
      ? count + (count === 1 ? ' result' : ' results')
      : active && active.phase !== 'submitting'
        ? phaseVerb(active.phase) + (active.percent === undefined ? '' : ' · ' + active.percent + '%')
        : resolved?.pending
          ? 'Check the queue for this run.'
          : !target
            ? 'Not submitted'
            : 'No longer in the queue';
  const available = () => !!currentWorkflow(actions) || (showToast.info('Workflow no longer available'), false);
  return (
    <View
      style={{ padding: t.layout.inset, gap: t.layout.related, borderRadius: t.radius.panel, backgroundColor: c.card }}
    >
      <Copy style={{ fontFamily: t.font.semibold }}>{name}</Copy>
      <Copy muted size="label" accessibilityLiveRegion="polite">
        {[connection, status].filter(Boolean).join(' · ')}
      </Copy>
      <Row style={{ flexWrap: 'wrap', gap: t.layout.related, justifyContent: 'space-between' }}>
        {!!target && !!resolved && !busy && actions.onViewRun && (
          <Action
            kind="text"
            small
            testID="chat-preview-job"
            onPress={() => {
              if (available()) actions.onViewRun?.(target);
            }}
          >
            {count ? 'View results' : 'View run'}
          </Action>
        )}
        {actions.onQueue && (
          <Action
            testID="chat-check-queue"
            kind="text"
            small
            onPress={() => {
              if (available()) actions.onQueue?.();
            }}
          >
            Check queue
          </Action>
        )}
      </Row>
    </View>
  );
}
