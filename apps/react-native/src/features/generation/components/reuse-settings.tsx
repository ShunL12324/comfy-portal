import { EmptyState } from '@/components/self-ui/empty-state';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { ItemList, ItemRow, SheetLoading } from '@/components/ui/design-system/sheet-content';
import { AlertCircle, Continue, FileText, Info, RotateCw, Workflow as WorkflowIcon } from '@/constants/icons';
import { SavedNodeFields } from '@/features/workflow/components/saved-node-fields';
import { WorkHeader } from '@/features/gallery/components/media-viewer/work-print';
import { ViewerDetailsSheet } from '@/features/gallery/components/media-viewer/viewer-details';
import { nodeGroups, nodeLabels } from '@/features/workflow/utils/node-browser';
import { buildNodeTree } from '@/features/workflow/utils/node-tree';
import { bypassedBy } from '@/features/workflow/utils/node-display';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { RestoreWorkflow } from '@/features/workflow/components/restore-workflow';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { savedAsset } from '@/features/workflow/services/reuse-source';
import { useSavedSettings } from '@/features/workflow/hooks/use-saved-settings';
import { initialPins, runNodeSummary } from '@/features/workflow/utils/run-nodes';
import { showToast } from '@/utils/toast';
import { useRef, useState, useMemo } from 'react';

interface ParametersProps {
  assetId: string;
  onClose: () => void;
  onStartEditing?: (assetId: string, nodeId?: string) => void;
  onAsk?: (id: string) => void;
  onPreview?: (id: string) => void;
  onOpenWorkflow?: (serverId: string, workflowId: string) => void;
  onRestored?: (serverId: string, workflowId: string) => void;
}

/** One sheet shared by the Run footer, the gallery viewer and History. Its
 * owner stays in place until dismissal, then receives exactly one action. */
export function ReuseSettings(props: ParametersProps) {
  return <ParametersSheet key={props.assetId} {...props} />;
}

function ParametersSheet({
  assetId,
  onClose,
  onStartEditing,
  onRestored,
  onOpenWorkflow,
  onAsk,
  onPreview,
}: ParametersProps) {
  const { source, graph, loading, retry, current, server } = useSavedSettings(assetId);
  const [exit, setExit] = useState<'close' | 'start'>();
  const [restoring, setRestoring] = useState(false);
  const hasConnection = useServersStore((state) => state.servers.length > 0);
  const [details, setDetails] = useState<'open' | 'closing'>();
  const [all, setAll] = useState(false);
  const [selected, setSelected] = useState<string>();
  const done = useRef(false);
  const action = useRef<(() => void) | null>(null);
  const close = () => setExit((pending) => pending ?? 'close');
  const dismiss = () => {
    if (done.current) return;
    done.current = true;
    if (action.current) action.current();
    else onClose();
  };
  const start = () => {
    if (!onStartEditing || exit || !graph || !current() || action.current) return;
    action.current = () => {
      if (current()) {
        if (selected && Object.hasOwn(graph, selected)) onStartEditing(assetId, selected);
        else onStartEditing(assetId);
      } else {
        showToast.info('The source changed. Reopen the image to check its settings.');
        onClose();
      }
    };
    // Preserve a single motion: dismiss in place, then hand the image to the editor.
    // A drag, a cancelled request or a tap with a stale source cannot start it.
    setExit('start');
  };
  const restored = (serverId: string, workflowId: string) => {
    if (action.current || done.current) return;
    const address = () => useServersStore.getState().servers.find((s) => s.id === serverId);
    const captured = address();
    const binding = () =>
      useWorkflowStore.getState().bindings.find((b) => b.serverId === serverId && b.id === workflowId);
    const created = binding();
    action.current = () => {
      if (onRestored && sameConnection(captured, address()) && created && binding()?.assetId === created.assetId) {
        onRestored(serverId, workflowId);
      } else {
        showToast.info('The connection or workflow changed. Check your workflow library.');
        onClose();
      }
    };
    setRestoring(false);
    close();
  };
  const node = selected && graph?.[selected];
  const produced = source?.metadata.producedBy;
  const setup = produced?.preparation;
  const linked = current();
  const recorded = !!(source?.metadata.workflowKey || source?.metadata.workflow);
  const preview =
    onPreview && source
      ? () => {
          if (savedAsset(assetId) === source) onPreview(assetId);
        }
      : undefined;
  const ask =
    onAsk && source && graph
      ? () => {
          if (action.current || exit || done.current || savedAsset(assetId) !== source) return;
          action.current = () => {
            if (savedAsset(assetId) === source) onAsk(assetId);
            else onClose();
          };
          close();
        }
      : undefined;
  const names = useMemo(
    () =>
      graph ? nodeLabels(nodeGroups(buildNodeTree(graph)), { schema: () => undefined }) : new Map<string, string>(),
    [graph],
  );
  const nodes = graph ? Object.values(graph) : [];
  // The saved print owns its controls. Today's pin order and seed policy do
  // not change yesterday's page. Old works use the graph's own suggestions.
  const summary = graph
    ? new Set(setup ? [...setup.pinnedIds, ...setup.usedIds] : initialPins(graph))
    : new Set<string>();
  const visible = all
    ? nodes
    : graph
      ? [...summary].flatMap((id) => (Object.hasOwn(graph, id) ? [graph[id]] : []))
      : [];
  const back = node ? () => setSelected(undefined) : all ? () => setAll(false) : undefined;
  const title = node ? names.get(node.id) || 'Parameters' : all ? 'Workflow snapshot' : 'Parameters';
  const home = !node && !all;
  const restore = !!source && !!graph && !linked && hasConnection && !!onRestored;
  const connected = linked && !!graph;
  const button =
    node || home ? (
      connected && onStartEditing ? (
        <Action
          testID={node ? 'reuse-edit-node' : 'reuse-start'}
          onPress={start}
          kind="primary"
          icon={Continue}
          iconActive={exit === 'start'}
          fill
        >
          {node ? 'Edit this node' : 'Start editing'}
        </Action>
      ) : home && !loading && restore ? (
        <Action
          testID="reuse-restore"
          kind="primary"
          fill
          onPress={() => {
            if (!done.current && savedAsset(assetId) === source) setRestoring(true);
          }}
        >
          Restore workflow
        </Action>
      ) : home && !loading ? (
        <Action kind="primary" fill onPress={close}>
          {source ? 'Back to ' + source.kind : 'Back'}
        </Action>
      ) : undefined
    ) : undefined;
  const address = produced?.serverAddress;
  const place =
    address && /^[a-z0-9.:[\]_-]+$/i.test(address)
      ? 'Original address · ' + address
      : 'This workflow is no longer linked.';
  const openSource = () => {
    if (!source || !current() || !onOpenWorkflow || action.current || exit) return;
    action.current = () => {
      if (current()) onOpenWorkflow(source.serverId, source.workflowId);
      else onClose();
    };
    close();
  };
  const fields = visible.map((n) => {
    const label = names.get(n.id) ?? n.class_type;
    const text =
      setup && bypassedBy(n.id, setup.bypassed) ? 'Bypassed' : runNodeSummary(n, { title: label, brief: true });
    return (
      <ItemRow
        flat
        key={n.id}
        testID={`reuse-node-${n.id}`}
        title={label}
        meta={text && text !== label ? [text] : undefined}
        metaLines={2}
        chevron
        onPress={() => setSelected(n.id)}
      />
    );
  });
  const service = produced?.serverName || (linked ? server?.name : undefined);
  return (
    <>
      <Sheet
        title={title}
        instantExit={exit === 'start'}
        open={!exit}
        onClose={close}
        onDismiss={dismiss}
        onBack={back}
        stackBehavior="push"
      >
        {!source ? (
          <Notice title="Original result unavailable">Return to Gallery and choose a saved result.</Notice>
        ) : node ? (
          <SavedNodeFields node={node} names={names} />
        ) : all ? (
          <ItemList>{fields}</ItemList>
        ) : (
          <>
            <WorkHeader asset={source} server={service} onAsk={ask} onPreview={preview} />
            {loading ? (
              <SheetLoading label="Reading saved settings" />
            ) : !graph ? (
              recorded ? (
                <EmptyState
                  align="message"
                  icon={AlertCircle}
                  title="Couldn’t read the snapshot"
                  action={
                    <Action kind="text" icon={RotateCw} onPress={retry}>
                      Retry
                    </Action>
                  }
                >
                  The original file is still available.
                </EmptyState>
              ) : (
                <EmptyState align="message" icon={FileText} title="No snapshot">
                  No workflow was saved with this file.
                </EmptyState>
              )
            ) : !linked ? (
              <Copy muted size="label">
                {place}
                {!hasConnection ? '\nNo connection available.' : ''}
              </Copy>
            ) : null}
            {!loading && (
              <ItemList>
                {fields}
                {graph && (
                  <ItemRow
                    title="All nodes"
                    flat
                    testID="reuse-all"
                    leading={{ icon: WorkflowIcon }}
                    trailing={<Copy muted>{nodes.length}</Copy>}
                    chevron
                    onPress={() => setAll(true)}
                  />
                )}
                <ItemRow
                  title="Details"
                  flat
                  testID="reuse-details"
                  leading={{ icon: Info }}
                  chevron
                  onPress={() => setDetails('open')}
                />
              </ItemList>
            )}
          </>
        )}
        {button}
      </Sheet>
      {source && details && (
        <ViewerDetailsSheet
          source={{
            asset: source,
            serverName: service,
            workflowName: produced?.workflowName,
            canOpen: linked && !!onOpenWorkflow,
          }}
          open={details === 'open'}
          onDone={() => setDetails(undefined)}
          onClose={() => setDetails('closing')}
          onPreview={preview}
          onOpenWorkflow={openSource}
          onParameters={graph ? () => setDetails(undefined) : undefined}
        />
      )}
      {restoring && <RestoreWorkflow assetId={assetId} onClose={() => setRestoring(false)} onRestored={restored} />}
    </>
  );
}
