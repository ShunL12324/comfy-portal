import { useNodeDisplayModel } from '@/features/comfy-node/components/node-display/node-display-provider';
import { PendingJob } from './media-preview/result-placeholder';
import {
  useGenerationQueue,
  useGenerationProgress,
  useGenerationStatus,
} from '@/features/generation/context/generation-context';
import { shortId } from '@/utils/format';
import { ServerStatus } from './generation-status-indicator';

interface RunTaskProps {
  resultsVisible: boolean;
  single?: boolean;
  onPress: () => void;
}

export function RunTask({ resultsVisible, onPress, single }: RunTaskProps) {
  const { status, currentNodeId, activeRunId, activePromptId, waitingPromptId, outstanding } = useGenerationStatus();
  const { workflow, titleOf } = useNodeDisplayModel();
  const { submitting } = useGenerationQueue();
  const node = currentNodeId ? workflow[currentNodeId] : undefined;
  const currentNodeName = currentNodeId && node ? titleOf(currentNodeId) : undefined;
  const { progress, downloadProgress, nodeProgress, files } = useGenerationProgress();

  if (status === 'idle') return null;
  // Only join labels that refer to the very same accepted request. During
  // a subsequent POST, Results shows Submitting and this row stays available.
  const showWaiting =
    waitingPromptId && (!single || waitingPromptId === activePromptId) && (!resultsVisible || submitting);
  const waiting = showWaiting ? <PendingJob key={waitingPromptId} id={waitingPromptId} onPress={onPress} /> : null;
  if (status === 'queued' && activePromptId && activePromptId === waitingPromptId) return waiting;

  const jobLabel = activePromptId ? `Job ${shortId(activePromptId)}` : undefined;
  return (
    <>
      <ServerStatus
        runId={activeRunId}
        outstanding={outstanding}
        phase={status}
        jobLabel={jobLabel}
        files={files}
        downloadProgress={downloadProgress}
        generationProgress={progress}
        nodeProgress={nodeProgress}
        currentNodeId={currentNodeId}
        currentNodeName={currentNodeName}
        onPress={onPress}
      />
      {waiting}
    </>
  );
}
