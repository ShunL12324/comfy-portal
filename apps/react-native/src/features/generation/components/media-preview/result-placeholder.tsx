import { TaskLine } from '../task-line';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, Row } from '@/components/ui/design-system/primitives';
import { Icon } from '@/components/ui/icon';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { designTokens as t } from '@/constants/design-tokens';
import { ImageIcon } from '@/constants/icons';
import {
  useGenerationActions,
  useGenerationQueue,
  useGenerationStatus,
} from '@/features/generation/context/generation-context';
import { useLostRun } from '@/features/generation/stores/lost-runs-store';
import { phaseVerb } from '@/features/generation/utils/run-results';
import { View } from 'react-native';
import { createContext, useContext, useEffect, useState } from 'react';
import { shortId } from '@/utils/format';
import { LostRunNotice } from './result-overlays';

// Results owns the visible queue row while open. Its action must reach
// the same queue sheet as the row next to Generate, including in split view.
export const OpenRunQueue = createContext<(() => void) | undefined>(undefined);

export function PendingJob({ id, onPress, remote }: { id: string; onPress?: () => void; remote?: boolean }) {
  const openQueue = useContext(OpenRunQueue);
  const { getQueue } = useGenerationActions();
  const { status, activePromptId, outstanding } = useGenerationStatus();
  const { queueRemaining } = useGenerationQueue();
  const [position, setPosition] = useState<number>();
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    let valid = true;
    void getQueue()
      .then(({ queue_running, queue_pending }) => {
        if (!valid) return;
        const index = queue_pending.findIndex((entry) => entry[1] === id);
        setPosition(
          queue_running.some((entry) => entry[1] === id) ? 0 : index < 0 ? undefined : queue_running.length + index + 1,
        );
        setSeen(true);
      })
      .catch(() => {
        if (valid) {
          setPosition(undefined);
          setSeen(true);
        }
      });
    return () => {
      valid = false;
    };
  }, [id, getQueue, queueRemaining]);
  const primary = remote || (status === 'queued' && activePromptId === id);
  const detail =
    position === 0
      ? 'Generating'
      : position
        ? `Queue position ${position}`
        : remote && id !== activePromptId
          ? seen
            ? 'Checking outputs'
            : 'Checking queue'
          : 'Queued';
  const job = `Job ${shortId(id)}`;
  const count = primary && outstanding > 1 ? `${outstanding} active jobs` : undefined;
  const row = <TaskLine title={position ? `Queued · Position ${position}` : detail} job={job} />;
  if (!onPress && !openQueue) return row;
  return (
    <PressSurface
      testID={primary ? 'run-status' : 'run-waiting-job'}
      accessibilityRole="button"
      accessibilityLabel={[detail, job, count, 'open queue'].filter(Boolean).join(', ')}
      onPress={onPress ?? openQueue}
    >
      {row}
    </PressSurface>
  );
}

/** Remains visible above an older result while a new run waits for its own outputs. */
export function WaitingJob() {
  const { waitingPromptId } = useGenerationStatus();
  const { submitting } = useGenerationQueue();
  if (!submitting) return waitingPromptId ? <PendingJob key={waitingPromptId} id={waitingPromptId} /> : null;
  return (
    <Row style={{ justifyContent: 'center', gap: t.layout.related, minHeight: t.height.touch }}>
      <RotatingSpinner size="sm" />
      <Copy size="label">Submitting</Copy>
    </Row>
  );
}

export function ResultPlaceholder({ serverId, workflowId }: { serverId?: string; workflowId?: string }) {
  const { status, activePromptId, waitingPromptId } = useGenerationStatus();
  const { submitting } = useGenerationQueue();
  const lost = useLostRun(serverId, workflowId);
  const verb = submitting ? 'Submitting' : phaseVerb(status);
  // When no output slot is mounted, the toolbar still owns the saving job and its progress.
  const saving = !submitting && status === 'downloading' && activePromptId;
  if (!verb && lost && serverId && workflowId) {
    return (
      <View
        className="bg-surface-base"
        style={{ flex: 1, justifyContent: 'center', paddingHorizontal: t.layout.section }}
      >
        <LostRunNotice serverId={serverId} workflowId={workflowId} />
      </View>
    );
  }
  return (
    <View
      className="bg-surface-base"
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: t.layout.section,
        gap: t.layout.related,
      }}
    >
      {!submitting && waitingPromptId ? (
        <PendingJob key={waitingPromptId} id={waitingPromptId} />
      ) : (
        <Row style={{ gap: t.layout.related }}>
          {verb ? <RotatingSpinner size="sm" /> : <Icon as={ImageIcon} size="sm" className="text-content-secondary" />}
          {saving ? null : !submitting && status === 'generating' && activePromptId ? (
            <Copy muted size="label" mono>
              Job {shortId(activePromptId)}
            </Copy>
          ) : (
            <Copy>{verb ?? 'Your results appear here'}</Copy>
          )}
        </Row>
      )}
      {!verb && (
        <Copy muted size="label" style={{ textAlign: 'center' }}>
          Set up the workflow, then generate
        </Copy>
      )}
    </View>
  );
}
