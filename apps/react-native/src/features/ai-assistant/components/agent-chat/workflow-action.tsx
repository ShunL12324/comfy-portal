import type { QueueTarget } from '@/features/generation/utils/queue-target';
import { AssistantReceipt } from './assistant-receipt';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { ItemRow } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { Check, Undo2, ChevronRight, Workflow as WorkflowIcon } from '@/constants/icons';
import {
  isCurrent,
  type WorkflowReview,
  type WorkflowProposal,
  type Decision,
} from '@/features/ai-assistant/tools/workflow-review';
import { undoIssue, type InputChange } from '@/features/ai-assistant/tools/workflow-history';
import {
  currentWorkflow,
  useWorkflowTarget,
  writeWorkflow,
  type WorkflowTarget,
} from '@/features/ai-assistant/tools/workflow-target';
import { useServersStore } from '@/features/server/stores/server-store';
import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import { nodeLabels, nodeGroups } from '@/features/workflow/utils/node-browser';
import { buildNodeTree } from '@/features/workflow/utils/node-tree';
import { displayedParameter, runNodeSummary } from '@/features/workflow/utils/run-nodes';
import { isPrivateParameter } from '@/features/workflow/utils/sensitive-input';
import type { Workflow } from '@/features/workflow/types';
import { showToast } from '@/utils/toast';
import { createContext, lazy, Suspense, useContext, useMemo, useState, useRef, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { ActivePrint } from './active-print';

export interface WorkflowActions extends WorkflowTarget {
  review: WorkflowReview;
  onViewRun?: (target: QueueTarget) => boolean;
  onQueue?: () => void;
  onOpenNode?: (nodeId: string) => void;
}
export const WorkflowActionContext = createContext<WorkflowActions | null>(null);

const Inspection = lazy(() =>
  import('./workflow-inspection').then((module) => ({ default: module.WorkflowInspection })),
);

/** Never show a stored tool payload. Views are resolved from the currently bound
 * editor, or the saved result's own snapshot if this is a read-only thread. */
export function WorkflowRead({ output }: { output: string }) {
  const actions = useContext(WorkflowActionContext);
  const saved = useContext(ActivePrint);
  const workflow = useWorkflowTarget(actions);
  const [open, setOpen] = useState(false);
  const c = useDesign();
  const title = 'Read ' + (workflow?.name ?? (saved ? 'saved settings' : 'workflow'));
  const initial = useMemo(() => {
    if (!output.startsWith('{')) return;
    try {
      const node: unknown = JSON.parse(output)?.node_id;
      return typeof node === 'string' ? node : undefined;
    } catch {
      return;
    }
  }, [output]);
  return (
    <>
      <PressSurface
        accessibilityRole="button"
        accessibilityLabel={title}
        testID="assistant-read-parameters"
        onPress={() => setOpen(true)}
        style={{ minHeight: t.height.touch, flexDirection: 'row', gap: t.layout.related, alignItems: 'center' }}
      >
        <Check size={t.icon.control} color={c.secondary} />
        <Copy muted size="label" numberOfLines={2} style={{ flexShrink: 1 }}>
          {title}
        </Copy>
        <ChevronRight size={t.icon.small} color={c.secondary} />
      </PressSurface>
      {open && (
        <Suspense fallback={<Copy muted>Reading settings…</Copy>}>
          <Inspection initial={initial} title={title} close={() => setOpen(false)} actions={actions} />
        </Suspense>
      )}
    </>
  );
}

function amount(key: string, value: InputChange['before']) {
  if (isPrivateParameter(key, value)) return 'Private';
  return typeof value === 'string'
    ? displayedParameter(key, value) || 'Empty'
    : typeof value === 'boolean'
      ? value
        ? 'On'
        : 'Off'
      : String(value);
}

function Changes({ items, names }: { items: readonly InputChange[]; names: Map<string, string> }) {
  const c = useDesign();
  return (
    <View>
      {items.map((change, index) => {
        const { nodeId, inputKey } = change;
        const before = amount(inputKey, change.before),
          after = amount(inputKey, change.after);
        const long = before.length + after.length > 20;
        return (
          <View
            key={JSON.stringify([nodeId, inputKey])}
            style={{
              paddingTop: index ? t.layout.rowY : 0,
              paddingBottom: t.layout.field,
              borderTopWidth: index ? 1 : 0,
              borderColor: c.line,
              flexDirection: long ? 'column' : 'row',
              flexWrap: 'wrap',
              gap: t.layout.related,
              justifyContent: 'space-between',
              alignItems: 'flex-start',
            }}
          >
            <Copy size="label" style={{ fontFamily: t.font.medium, flexShrink: 1 }}>
              {names.get(nodeId) || change.title} · {parameterLabel(inputKey)}
            </Copy>
            <View style={{ flexDirection: long ? 'column' : 'row', gap: t.layout.related, maxWidth: '100%' }}>
              <Copy selectable size="label" muted style={{ flexShrink: 1 }}>
                {before}
              </Copy>
              <Copy selectable size="label" style={{ fontFamily: t.font.medium, flexShrink: 1 }}>
                → {after}
              </Copy>
            </View>
          </View>
        );
      })}
    </View>
  );
}

/** Avoid suggesting one canvas or sampler applies to a more complex graph. */
function runFacts(graph?: Workflow) {
  const nodes = Object.values(graph ?? {});
  const sizes = nodes
    .map((n) => n.inputs)
    .filter((p) => Number.isSafeInteger(p.width) && Number.isSafeInteger(p.height));
  const steps = nodes.map((n) => n.inputs.steps).filter((n) => typeof n === 'number');
  const size = sizes.length === 1 ? sizes[0] : null;
  return [
    size && size.width + ' × ' + size.height,
    steps.length === 1 && steps[0] + ' steps',
    size && Number.isSafeInteger(size.batch_size) && size.batch_size > 1 && size.batch_size + ' images',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function WorkflowAction({
  callId,
  actions,
  summary,
}: {
  callId: string;
  actions: WorkflowActions;
  summary?: string;
}) {
  const { serverId, review } = actions;
  const proposal = useSyncExternalStore(review.subscribe, () => review.get(callId));
  const receipt = useSyncExternalStore(review.subscribe, () => review.receipt(callId));
  const last = useSyncExternalStore(review.history.subscribe, review.history.peek);
  const server = useServersStore((s) =>
    proposal || receipt ? s.servers.find((server) => server.id === serverId) : undefined,
  );
  const relevant = !!proposal || !!receipt || last?.callId === callId;
  const record = useWorkflowTarget(relevant ? actions : null);
  const workflow = actions.current && !actions.current() ? undefined : record;
  const names = useMemo(
    () => nodeLabels(nodeGroups(buildNodeTree(workflow?.data ?? {})), { schema: () => undefined }),
    [workflow?.data],
  );
  const c = useDesign();
  const [confirmation, confirm] = useState<{ proposal: WorkflowProposal }>();
  const approval = useRef<typeof confirmation>(undefined);
  const card = { backgroundColor: c.card, padding: t.layout.inset, borderRadius: t.radius.panel, gap: t.layout.field };
  const buttons = { justifyContent: 'space-between', gap: t.layout.related, flexWrap: 'wrap' } as const;
  if (receipt)
    return workflow ? (
      <AssistantReceipt receipt={receipt} name={workflow.name} connection={server?.name} actions={actions} />
    ) : (
      <Copy muted>Workflow no longer available.</Copy>
    );
  if (!proposal) {
    if (!workflow || last?.callId !== callId)
      return summary ? (
        <Copy size="label" muted>
          {summary}
        </Copy>
      ) : null;
    const changed = actions.reuseAssetId !== undefined && actions.onOpenNode ? last.changes[0] : undefined;
    const conflict = undoIssue(last, workflow.data);
    return (
      <View style={card}>
        <Changes items={last.changes} names={names} />
        {!!conflict && (
          <Copy size="label" accessibilityRole="alert" style={{ color: c.danger }}>
            {conflict}
          </Copy>
        )}
        <Row style={buttons}>
          <Action
            kind="text"
            disabled={!!conflict}
            icon={Undo2}
            small
            onPress={() => {
              const data = currentWorkflow(actions)?.data;
              if (!data) return showToast.error('Workflow no longer available');
              const error = review.history.undo(
                data,
                (updates, expected) => writeWorkflow(actions, updates, expected),
                callId,
              );
              if (error) showToast.error('Couldn’t undo changes', error);
              else showToast.success('Changes undone');
            }}
          >
            Undo
          </Action>
          {changed && (
            <Action
              kind="text"
              small
              label={'Open draft, ' + (names.get(changed.nodeId) ?? changed.title)}
              onPress={() => {
                const node = currentWorkflow(actions)?.data[changed.nodeId];
                if (
                  !node ||
                  node.class_type !== changed.classType ||
                  !last.stillCurrent() ||
                  last !== review.history.peek()
                ) {
                  showToast.info('This draft has changed. Open it from the result again.');
                  return;
                }
                actions.onOpenNode?.(changed.nodeId);
              }}
            >
              Open draft
            </Action>
          )}
        </Row>
      </View>
    );
  }
  const decide = (answer: Decision) => {
    if (review.get(callId) === proposal) review.decide(callId, answer);
  };
  const stale = !workflow || !isCurrent(proposal, workflow.data, server);
  const label = stale
    ? 'Read again'
    : proposal.kind === 'edit'
      ? actions.reuseAssetId
        ? 'Apply to draft'
        : 'Apply'
      : 'Generate';
  const destination = server ? `${server.name} · ${server.host}:${server.port}` : 'Server removed';
  const facts = runFacts(workflow?.data);
  return (
    <View testID="workflow-agent-review" style={card}>
      {proposal.kind === 'edit' ? (
        <>
          {actions.reuseAssetId !== undefined && (
            <Copy muted size="label">
              Only this draft will change.
            </Copy>
          )}
          <Changes names={names} items={proposal.changes} />
        </>
      ) : proposal.kind === 'choose' ? (
        <>
          {proposal.nodes.map((id) => {
            const node = workflow?.data[id];
            if (!node) return null;
            const summary = runNodeSummary(node);
            return (
              <ItemRow
                key={id}
                testID={'assistant-pick-' + id}
                leading={{ icon: WorkflowIcon }}
                title={names.get(id) ?? node.class_type}
                meta={summary ? [summary] : undefined}
                chevron
                onPress={stale ? undefined : () => decide({ nodeId: id })}
              />
            );
          })}
        </>
      ) : (
        <View style={{ gap: t.layout.label }}>
          <Copy style={{ fontFamily: t.font.medium }}>{workflow?.name || 'Workflow removed'}</Copy>
          <Copy size="label" muted>
            {destination}
          </Copy>
          {!!facts && (
            <Copy size="label" muted>
              {facts}
            </Copy>
          )}
        </View>
      )}
      {stale && (
        <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
          {!proposal.matches(server)
            ? 'The connection changed. Check it before continuing.'
            : workflow
              ? 'The workflow changed. Your edits are still in place.'
              : 'This workflow is no longer available.'}
        </Copy>
      )}
      <Row style={buttons}>
        <Action kind="text" onPress={() => decide('cancel')}>
          Cancel
        </Action>
        {(stale || proposal.kind !== 'choose') && (
          <Action
            kind="primary"
            small
            disabled={!workflow || !server}
            onPress={() => {
              if (stale) decide('reread');
              else if (proposal.kind === 'run') {
                const next = { proposal };
                approval.current = next;
                confirm(next);
              } else decide('accept');
            }}
          >
            {label}
          </Action>
        )}
      </Row>
      {proposal.kind === 'run' && (
        <ConfirmDialog
          title={`Run ${workflow?.name || 'workflow'}?`}
          isOpen={!stale && proposal === confirmation?.proposal}
          description={'Send this ' + (actions.reuseAssetId ? 'draft' : 'workflow') + ' to ' + destination + '.'}
          confirmText="Generate"
          onClose={() => {
            approval.current = undefined;
            confirm(undefined);
          }}
          onConfirm={() => {
            if (stale || approval.current !== confirmation || confirmation?.proposal !== proposal) return;
            approval.current = undefined;
            confirm(undefined);
            decide('accept');
          }}
        />
      )}
    </View>
  );
}
