import { Queue } from '@/constants/icons';
import { Copy } from '@/components/ui/design-system/primitives';
import { EmptyState } from '@/components/self-ui/empty-state';
import { designTokens as t } from '@/constants/design-tokens';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import type { Server } from '@/features/server/types';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { StopSupport } from '@/services/comfy-client';
import { showToast } from '@/utils/toast';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useShallow } from 'zustand/react/shallow';
import { retryDownload } from '../services/retry-download';
import { type PendingJob, usePendingJobsStore } from '../stores/pending-jobs-store';
import { belongsToServer } from '../utils/job-identity';
import { queueJobTitle, queueRowAction, type ParsedQueueItem } from '../utils/queue-items';
import { recentReceipts, targetFor, type QueueTarget } from '../utils/queue-target';
import { QueueRow } from './queue-row';

export function QueueList({
  server,
  items,
  currentRun,
  downloadingId,
  stop,
  stale,
  busy,
  onSelect,
  onOpen,
}: {
  server: Server;
  items: ParsedQueueItem[];
  downloadingId?: string;
  currentRun?: { id: string; progress: { value: number; max: number } };
  stop?: StopSupport;
  stale: boolean;
  busy: boolean;
  onSelect: (item: ParsedQueueItem, title: string) => void;
  onOpen: (target: QueueTarget) => void;
}) {
  const jobs = usePendingJobsStore(useShallow((state) => state.jobs.filter((job) => belongsToServer(job, server))));
  const workflows = useWorkflowStore(
    useShallow((state) => state.workflow.filter((record) => record.serverId === server.id)),
  );
  const assets = useMediaStore((state) => state.assets);
  const records = useMemo(() => new Map(workflows.map((record) => [record.id, record])), [workflows]);
  const recent = useMemo(
    () => recentReceipts(server, jobs, assets, new Set(items.map((item) => item.promptId))),
    [server, jobs, assets, items],
  );
  const [retry, setRetry] = useState<PendingJob>();
  const download = async (job: PendingJob) => {
    if (stale || retry) return;
    setRetry(job);
    try {
      const outcome = await retryDownload(server, job);
      if (outcome === 'failed') showToast.info('Couldn’t save all files. Try again.');
      else if (outcome === 'checking') showToast.info('Still checking for outputs.');
    } finally {
      setRetry(undefined);
    }
  };
  const limited = items.some((item) => item.isRunning && item.isOwn) && stop && !stop.ok;
  return (
    <View>
      {!items.length && (
        <EmptyState align="message" icon={Queue} title="Queue is empty">
          Start a run to see it here.
        </EmptyState>
      )}
      {items.map((item, index) => {
        const { promptId, isOwn, isRunning } = item;
        if (!isOwn)
          return (
            <QueueRow
              key={promptId}
              promptId={promptId}
              title="Other device"
              detail={isRunning ? 'Running · Read only' : 'Queued · Read only'}
              readOnly
            />
          );
        const progress = !stale && currentRun?.id === promptId ? currentRun.progress : undefined;
        const job = jobs.find((entry) => entry.promptId === promptId);
        const record = job && records.get(job.workflowId);
        const title = queueJobTitle(item, server, jobs, workflows);
        const action = queueRowAction(item, stop);
        const allowed = !stale && (action.kind === 'remove' || action.kind === 'stop') ? action.kind : undefined;
        const running = isRunning || !!progress;
        let detail = running ? 'Generating' : `Queued · Position ${index + 1}`;
        if (progress && progress.max > 0)
          detail += ` · ${Math.min(100, Math.max(0, Math.round((100 * progress.value) / progress.max)))}%`;
        if (!stale && action.kind === 'stop-unavailable') detail += '\nCan’t stop here';
        return (
          <QueueRow
            key={promptId}
            promptId={promptId}
            title={title}
            detail={detail}
            workflowId={job?.workflowId}
            image={record?.thumbnail}
            locked={stale}
            action={allowed}
            busy={busy}
            onOpen={!stale && job && record && !job.queueRemoval ? () => onOpen(targetFor(job)) : undefined}
            onAction={allowed ? () => onSelect(item, title) : undefined}
          />
        );
      })}
      {limited && !stale && (
        <Copy testID="queue-stop-unavailable" muted size="label" style={{ marginTop: t.layout.field }}>
          {stop.reason}
        </Copy>
      )}
      {!!recent.length && (
        <Copy size="label" muted style={{ marginTop: t.layout.section, marginBottom: t.layout.label }}>
          Recent
        </Copy>
      )}
      {recent.map(({ target, asset, saved, transfer }) => {
        const record = records.get(target.workflowId);
        const downloadReady = !stale && transfer && !!saved && downloadingId !== target.promptId;
        const label = transfer ? (downloadReady ? 'Incomplete' : 'Checking outputs') : `${saved} saved`;
        return (
          <QueueRow
            key={JSON.stringify([target.workflowId, target.promptId])}
            title={asset?.metadata.producedBy?.workflowName || record?.name || 'Saved run'}
            promptId={target.promptId}
            detail={label}
            workflowId={target.workflowId}
            image={asset?.kind === 'image' ? asset.path : record?.thumbnail}
            locked={stale}
            action={downloadReady ? 'download' : undefined}
            onAction={downloadReady ? () => download(transfer) : undefined}
            busy={!!retry}
            onOpen={!stale && record ? () => onOpen(target) : undefined}
          />
        );
      })}
    </View>
  );
}
