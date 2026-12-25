import { TaskLine } from './task-line';
import { ProgressTrack } from '@/components/ui/design-system/interaction-motion';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t } from '@/constants/design-tokens';
import { phaseVerb, type RunPhase } from '@/features/generation/utils/run-results';

interface ServerStatusProps {
  phase: RunPhase;
  jobLabel?: string;
  files?: { saved: number; total: number };
  downloadProgress: number;
  generationProgress: { value: number; max: number };
  nodeProgress?: { completed: number; total: number };
  runId?: string;
  outstanding: number;
  currentNodeId?: string;
  currentNodeName?: string;
  onPress: () => void;
}

function readout(phase: RunPhase, { value, max }: ServerStatusProps['generationProgress'], download: number) {
  if (phase === 'downloading' && Number.isFinite(download) && download >= 0 && download <= 100) {
    return { text: Math.round(download) + '%', ratio: download / 100 };
  }
  if (
    phase === 'generating' &&
    Number.isFinite(max) &&
    max > 0 &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= max
  ) {
    return { text: `${value} / ${max} steps`, ratio: value / max };
  }
}

/** Commit the current job's text together. Only the bar eases between reports.
 * A keyed exit animation would leave the old node and steps over the new phase. */
export function ServerStatus({
  phase,
  jobLabel,
  files,
  downloadProgress,
  generationProgress,
  nodeProgress,
  currentNodeId,
  runId,
  outstanding,
  currentNodeName,
  onPress,
}: ServerStatusProps) {
  const title = phaseVerb(phase);
  if (!title) return null;
  const saving = phase === 'downloading';
  const generating = phase === 'generating';
  const node = generating ? currentNodeName : undefined;
  const nodeRef = node || (generating && currentNodeId && `Node ${currentNodeId}`);
  const count = outstanding > 1 && `${outstanding} active jobs`;
  const progress = readout(phase, generationProgress, downloadProgress);
  const detail =
    generating && nodeProgress && nodeProgress.total > 0
      ? `Nodes ${nodeProgress.completed} / ${nodeProgress.total}`
      : undefined;
  const metric =
    saving && files ? `${files.saved} of ${files.total}` : progress && Math.round(progress.ratio * 100) + '%';
  return (
    <PressSurface
      testID="run-status"
      accessibilityRole="button"
      accessibilityLabel={[title, nodeRef, (!nodeRef || count) && jobLabel, count, 'open queue']
        .filter(Boolean)
        .join(', ')}
      accessibilityValue={progress && { text: [progress.text, detail].filter(Boolean).join(', ') }}
      onPress={onPress}
    >
      <TaskLine title={title} job={jobLabel} node={node} metric={metric}>
        {progress && (
          <ProgressTrack
            duration={t.motion.taskProgress}
            style={{ height: t.print.taskTrack }}
            phaseKey={`${runId}:${saving ? 'saving' : 'node:' + (currentNodeId ?? 'steps')}`}
            value={progress.ratio}
            label={saving ? 'Saving output files' : 'Current node steps'}
          />
        )}
      </TaskLine>
    </PressSurface>
  );
}
