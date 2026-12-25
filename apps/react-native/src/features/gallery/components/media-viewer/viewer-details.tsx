import { WorkHeader } from './work-print';
import { GlassScope } from '@/components/ui/design-system/glass';
import type { DesignMode } from '@/constants/design-tokens';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { ItemRow, Property, PropertyList } from '@/components/ui/design-system/sheet-content';
import { RotateCw, Workflow } from '@/constants/icons';
import { getAssetWorkflow, type MediaAsset } from '@/features/gallery/stores/media-store';
import { mediaTime } from '@/features/gallery/utils/media-time';
import { filenameOf, outputFormat, workName, workTitle } from '@/features/generation/utils/result-labels';
import { formatDateTime } from '@/utils/format';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ViewerSource } from './use-media-viewer-actions';

interface SnapshotSummary {
  asset: MediaAsset;
  attempt: number;
  nodes?: number;
  title?: string;
}

// A snapshot may contain prompts and private input paths. Read only when requested,
// retain the node count and the selected output's title, and never render the graph.
function useSnapshotSummary(asset: MediaAsset, open: boolean) {
  const [summary, setSummary] = useState<SnapshotSummary>();
  const [attempt, setAttempt] = useState(0);
  const recorded = !!(asset.metadata.workflow || asset.metadata.workflowKey);
  const current = summary?.asset === asset && summary.attempt === attempt ? summary : undefined;
  useEffect(() => {
    if (!open || !recorded || current) return;
    let active = true;
    void getAssetWorkflow(asset)
      .then((graph) => {
        if (!active) return;
        const id = asset.metadata.outputNode?.id;
        const node = graph && id ? graph[id] : undefined;
        const title = node?._meta?.title || node?.class_type;
        setSummary({
          asset,
          attempt,
          nodes: graph ? Object.keys(graph).length : undefined,
          title: typeof title === 'string' ? title.trim() : undefined,
        });
      })
      .catch(() => {
        if (active) setSummary({ asset, attempt });
      });
    return () => {
      active = false;
    };
  }, [asset, attempt, current, open, recorded]);
  return {
    summary: current,
    loading: recorded && !current,
    retry: () => setAttempt((value) => value + 1),
  };
}

export function ViewerDetailsSheet({
  source,
  open,
  onClose,
  onOpenWorkflow,
  onParameters,
  onDone,
  onPreview,
  mode,
}: {
  source: ViewerSource;
  open: boolean;
  onClose: () => void;
  onOpenWorkflow: () => void;
  onParameters?: () => void;
  onDone?: () => void;
  onPreview?: () => void;
  mode?: DesignMode;
}) {
  const { asset, serverName, workflowName, canOpen } = source;
  const { summary, loading, retry } = useSnapshotSummary(asset, open);
  const pending = useRef<'parameters' | (() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (open) pending.current = undefined;
  }, [open]);
  const { timestamp, sourceId } = asset.metadata;
  const time = mediaTime(timestamp);
  const date = time ? new Date(time) : undefined;
  const filename = filenameOf(sourceId);
  const kind = asset.kind === 'image' ? 'Image' : 'Video';
  const format = outputFormat(asset.path, filename) ?? kind;
  // The print title can be the individual filename. The Output fact
  // identifies the writer node, even for a multi-file batch.
  const output = workName(asset.metadata.outputNode?.title) || workName(summary?.title) || workTitle(asset.metadata);
  const failed = !!summary && summary.nodes === undefined;
  const count = summary?.nodes;
  const snapshot =
    count === undefined ? (failed ? 'Unavailable' : 'Not recorded') : count + (count === 1 ? ' node' : ' nodes');
  const sheet = (
    <Sheet
      title="Details"
      open={open}
      stackBehavior="push"
      onClose={onClose}
      onDismiss={() => {
        onDone?.();
        const next = pending.current;
        pending.current = undefined;
        if (next === 'parameters') onParameters?.();
        else next?.();
      }}
    >
      <WorkHeader onPreview={onPreview} asset={asset} server={serverName} workflow={workflowName} />
      <PropertyList layout="spread">
        <Property label="Workflow" value={workName(workflowName) || 'Not recorded'} />
        <Property label="Server" value={workName(serverName) || 'Not recorded'} />
        <Property label="Output" value={output || 'Not recorded'} />
        <Property label="Format" value={format} />
        <Property
          label="Created"
          value={date && Number.isFinite(date.getTime()) ? formatDateTime(date) : 'Not recorded'}
        />
        <Property label="Snapshot" loading={loading} value={snapshot} />
      </PropertyList>
      {failed && (
        <Notice title="Couldn’t read the saved snapshot" action={{ label: 'Retry', icon: RotateCw, onPress: retry }}>
          Other details are still available.
        </Notice>
      )}
      {canOpen ? (
        <ItemRow
          flat
          chevron
          testID="details-open"
          title="Open workflow"
          leading={{ icon: Workflow }}
          onPress={() => {
            if (pending.current) return;
            pending.current = onOpenWorkflow;
            onClose();
          }}
        />
      ) : (
        <Copy muted size="label">
          The original workflow is unavailable. This result stays in Gallery.
        </Copy>
      )}
      {onParameters && (
        <Action
          testID="details-parameters"
          kind="primary"
          fill
          onPress={() => {
            if (pending.current) return;
            pending.current = 'parameters';
            onClose();
          }}
        >
          View parameters
        </Action>
      )}
    </Sheet>
  );
  return mode ? <GlassScope mode={mode}>{sheet}</GlassScope> : sheet;
}
