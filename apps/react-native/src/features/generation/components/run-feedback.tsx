import { SearchableBottomSheet } from '@/components/common/selectors/bottom-sheet';
import { useModelOptions } from '@/components/common/selectors/model/use-model-options';
import { useModelRefresh } from '@/components/common/selectors/model/use-model-refresh';
import { CloseButton } from '@/components/ui/design-system/close-button';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import type { Server } from '@/features/server/types';
import { editorGraph } from '@/features/workflow/stores/editor-graph';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { Node, Workflow } from '@/features/workflow/types';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { showToast } from '@/utils/toast';
import { useIsFocused } from 'expo-router/react-navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { retryDownload } from '../services/retry-download';
import { usePendingJobsStore } from '../stores/pending-jobs-store';
import { currentFailure, dismissRunFailure, sameAttempt, type RunFailure } from '../stores/run-failure-store';
import { runIssue } from '../utils/run-issue';

const folders = ['checkpoints'];
type RepairTarget = { node: Node; failure: RunFailure };
function ChooseCheckpoint({
  server,
  target,
  onClose,
  onChoose,
}: {
  server: Server;
  target: RepairTarget;
  onClose: () => void;
  onChoose: (value: string) => void;
}) {
  const { node } = target;
  const { options } = useModelOptions({
    serverId: server.id,
    classType: node.class_type,
    inputName: 'ckpt_name',
    folders,
  });
  const { refresh, current } = useModelRefresh(server.id, folders);
  const installed = options.filter((item) => item.value !== node.inputs.ckpt_name);
  return (
    <SearchableBottomSheet
      title="Checkpoints"
      searchNoun="checkpoints"
      options={installed}
      isVisible
      onClose={onClose}
      onSelect={(value) => {
        if (!current() || !installed.some((item) => item.value === value)) return;
        onChoose(value);
      }}
      showRefreshButton
      onRefresh={refresh}
      emptyComponent={<Copy muted>No other checkpoints available.</Copy>}
    />
  );
}

const offlineIssue = {
  title: 'Server offline',
  detail: 'Reconnect to generate. Your edits are saved.',
  label: 'Reconnect',
  action: 'offline',
} as const;

/** The recovery action takes the place of Generate. Dismissing a failed
 * transfer keeps a route to its exact pending download, never a resubmission. */
export function RunFeedback({
  server,
  workflowId,
  workflow,
  offline,
  onCloseOffline,
  failure,
  dismissed,
  dismiss,
  onOpen,
  onQueue,
  onNodes,
  onRetry,
  submitting,
  children,
}: {
  server: Server;
  workflowId: string;
  workflow: Workflow;
  offline: boolean;
  onCloseOffline: () => void;
  failure?: RunFailure;
  dismissed?: RunFailure;
  dismiss: (failure: RunFailure) => void;
  onOpen: (id: string) => void;
  onQueue: () => void;
  onNodes: () => void;
  onRetry: (failure: RunFailure) => void;
  submitting: boolean;
  children: ReactNode;
}) {
  const focused = useIsFocused();
  const gutter = usePageGutter();
  const { bottom } = useContentInsets();
  const refresh = useServersStore((state) => state.refreshServer);
  const job = usePendingJobsStore((state) =>
    failure?.pending ? state.jobs.find((item) => sameAttempt(item, failure.pending)) : undefined,
  );
  const [target, setTarget] = useState<RepairTarget>();
  const [retrying, setRetrying] = useState<RunFailure>();
  const inFlight = useRef<RunFailure | undefined>(undefined);
  const resolved = failure && (!currentFailure(server, workflowId, failure) || (!!failure.pending && !job));
  useEffect(() => {
    if (resolved && failure) dismissRunFailure(server.id, workflowId, failure);
  }, [server.id, workflowId, resolved, failure]);
  const issue = offline ? offlineIssue : failure && !resolved ? runIssue(failure, workflow) : undefined;
  if (!issue) return children;
  const close = () => {
    if (offline) onCloseOffline();
    else if (failure) dismiss(failure);
  };
  if (!offline && failure === dismissed && issue.action !== 'download') return children;
  const current = () => {
    const live = useServersStore.getState().servers.find((item) => item.id === server.id);
    return !!live && sameConnection(server, live) && !!failure && currentFailure(live, workflowId, failure);
  };
  const repair = async () => {
    if (!focused || submitting) return;
    if (issue.action === 'offline') {
      try {
        await refresh(server.id);
        const active = useServersStore.getState().servers.find((item) => item.id === server.id);
        if (sameConnection(server, active) && active?.status === 'online') onCloseOffline();
        else showToast.info('Still offline. Check the connection.');
      } catch {
        showToast.info('Couldn’t reconnect.');
      }
      return;
    }
    if (!failure || !current()) return;
    switch (issue.action) {
      case 'queue':
        onQueue();
        break;
      case 'retry':
        onRetry(failure);
        break;
      case 'download': {
        if (!job || inFlight.current) return;
        inFlight.current = failure;
        setRetrying(failure);
        try {
          const outcome = await retryDownload(server, job);
          if (!current()) return;
          if (outcome === 'done') dismissRunFailure(server.id, workflowId, failure);
          else if (outcome === 'failed') showToast.info('Couldn’t save all files. Try again.');
          else if (outcome === 'checking') showToast.info('Still checking for outputs.');
        } finally {
          inFlight.current = undefined;
          setRetrying(undefined);
        }
        break;
      }
      case 'model':
        if (issue.node) setTarget({ failure, node: workflow[issue.node] });
        break;
      case 'nodes':
        close();
        onNodes();
        break;
      case 'edit':
        if (issue.node) {
          close();
          onOpen(issue.node);
        }
        break;
    }
  };
  const busy = offline ? server.status === 'refreshing' : !!retrying;
  const button = (
    <Action testID="run-repair" fill kind="primary" disabled={submitting || busy} loading={busy} onPress={repair}>
      {issue.label}
    </Action>
  );
  if (!offline && failure === dismissed && issue.action === 'download') {
    return (
      <>
        <View style={{ paddingHorizontal: gutter }}>
          <Action kind="text" testID="run-repair" disabled={busy || submitting} onPress={repair}>
            {issue.label}
          </Action>
        </View>
        {children}
      </>
    );
  }
  return (
    <View
      style={{
        paddingHorizontal: gutter,
        paddingTop: t.print.rowTiny,
        paddingBottom: Math.max(bottom, t.layout.field),
        gap: t.layout.related,
      }}
    >
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}
      >
        <View style={{ flex: 1 }}>
          <Copy size="body" style={{ fontWeight: '600' }}>
            {issue.title}
          </Copy>
          <Copy size="label" muted numberOfLines={3}>
            {issue.detail}
          </Copy>
        </View>
        {issue.action !== 'queue' && <CloseButton testID="run-dismiss-error" label="Dismiss error" onPress={close} />}
      </View>
      {button}
      {target && target.failure === failure && issue.action === 'model' && (
        <ChooseCheckpoint
          server={server}
          target={target}
          onClose={() => setTarget(undefined)}
          onChoose={(value) => {
            setTarget(undefined);
            const original = target.node;
            if (!current() || editorGraph(workflowId, server.id)?.[original.id] !== original) {
              showToast.info('The node changed. Review it before choosing a checkpoint.');
              return;
            }
            useWorkflowStore
              .getState()
              .updateNodeInputs(workflowId, [{ nodeId: original.id, inputKey: 'ckpt_name', value }]);
            if (editorGraph(workflowId, server.id)?.[original.id]?.inputs.ckpt_name === value) {
              dismissRunFailure(server.id, workflowId, failure);
              showToast.info('Checkpoint updated');
            }
          }}
        />
      )}
    </View>
  );
}
