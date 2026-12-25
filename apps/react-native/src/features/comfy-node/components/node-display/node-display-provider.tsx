import {
  NodeCardProvider,
  type NodeCardAction,
  type NodeCardContextValue,
  type NodeCardState,
} from '@/features/comfy-node/components/node/common/node-card-context';
import { useUndo } from '@/components/ui/design-system/use-undo';
import { haptics } from '@/utils/haptics';
import { getNodeDisplay, useNodeSelection, useNodeDisplayStore } from '@/features/workflow/stores/node-display-store';
import type { Workflow } from '@/features/workflow/types';
import {
  changeBypass,
  nodeGroups,
  nodeLabels,
  sameMembers,
  type NodeGroup,
} from '@/features/workflow/utils/node-browser';
import { summarizeBypass } from '@/features/workflow/utils/bypass-summary';
import { bypassedBy, type DisplayContext, type SchemaLookup } from '@/features/workflow/utils/node-display';
import {
  buildNodeTree,
  flattenTree,
  indexSubgraphs,
  type TreeItem,
  type TreeNodeItem,
  type TreeSubgraphItem,
} from '@/features/workflow/utils/node-tree';
import { checkRunPrompt, withoutUiOnlyNodes, type RunPromptCheck } from '@/features/workflow/utils/run-prompt';
import { useNodeSchemas } from '@/hooks/use-node-schemas';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { BypassConfirmSheet, type BypassQuestion } from './bypass-confirm-sheet';

export type MenuTarget = string | NodeGroup;

export interface NodeDisplayValue {
  workflowId: string;
  serverId: string;
  workflow: Workflow;
  tree: TreeItem[];
  flat: { item: TreeItem; path: string[] }[];
  subgraphs: Map<string, TreeSubgraphItem>;
  ctx: DisplayContext;
  schema: SchemaLookup;
  groups: NodeGroup[];
  check: RunPromptCheck | null;
  itemOf: (key: string) => TreeItem | undefined;
  bypassKey: (id: string) => string | null;
  titleOf: (key: string) => string;
  pins: string[];
  togglePin: (id: string) => void;
  undo: ReturnType<typeof useUndo>;
  menu: MenuTarget | null;
  openMenu: (target: MenuTarget | null) => void;
  bypassGroup: (group: NodeGroup) => void;
  restoreBypasses: () => void;
  groupOf: (key: string) => NodeGroup | undefined;
  runAction: (key: string, action: NodeCardAction) => void;
  /** What a bypassed card says: its own pass-through, or the subgraph that skips it. */
  bypassOf: (item: TreeItem) => NodeCardState['bypass'];
}

const NodeDisplayContext = createContext<NodeDisplayValue | null>(null);

export function useNodeDisplayModel() {
  const value = useContext(NodeDisplayContext);
  if (!value) throw new Error('useNodeDisplayModel must be used within a NodeDisplayProvider');
  return value;
}

// Nodes, the editing page and the node editor all read the same ordered list of pins.
export function NodeDisplayProvider({
  workflowId,
  serverId,
  workflow,
  originalId,
  children,
}: {
  workflowId: string;
  serverId: string;
  workflow: Workflow;
  originalId?: string;
  children: ReactNode;
}) {
  const store = useNodeDisplayStore.getState;
  const { offer, undo: undoAction, dismiss, current } = useUndo();
  const undo = useMemo(() => ({ offer, undo: undoAction, dismiss, current }), [offer, undoAction, dismiss, current]);

  const tree = useMemo(() => buildNodeTree(workflow), [workflow]);
  const flat = useMemo(() => flattenTree(tree), [tree]);
  const subgraphs = useMemo(() => indexSubgraphs(tree), [tree]);
  const nodes = useMemo(
    () => new Map(flat.filter(({ item }) => item.kind === 'node').map(({ item }) => [item.id, item as TreeNodeItem])),
    [flat],
  );
  const classKey = useMemo(
    () => [...new Set(Object.values(workflow).map((node) => node.class_type))].sort().join('\n'),
    [workflow],
  );
  const schemas = useNodeSchemas(serverId, classKey);
  const schema = useCallback<SchemaLookup>((classType) => schemas[classType], [schemas]);
  const { display, pins } = useNodeSelection(workflowId, workflow, originalId);
  const ctx = useMemo<DisplayContext>(() => ({ schema }), [schema]);
  const bypassKey = useCallback((id: string) => bypassedBy(id, display.bypassed), [display.bypassed]);
  const itemOf = useCallback((key: string) => subgraphs.get(key) ?? nodes.get(key), [subgraphs, nodes]);
  const groups = useMemo(() => nodeGroups(tree), [tree]);
  const labels = useMemo(() => nodeLabels(groups, ctx), [groups, ctx]);
  const titleOf = useCallback((id: string) => labels.get(id) ?? 'Node unavailable', [labels]);
  const groupOf = useCallback(
    (key: string) => {
      const stored = display.bypassGroups?.find((row) => row.members.includes(key));
      return stored && groups.find((group) => !group.prefix && sameMembers(group.members, stored.members));
    },
    [display.bypassGroups, groups],
  );

  // Until every class's types are in, a bypass would look as if nothing passes through it.
  const ready = useMemo(() => classKey.split('\n').every((type) => type in schemas), [classKey, schemas]);
  const check = useMemo(
    () => (ready ? checkRunPrompt(withoutUiOnlyNodes(workflow), display, schema) : null),
    [ready, workflow, display, schema],
  );

  const [menu, openMenu] = useState<MenuTarget | null>(null);
  const [confirm, setConfirm] = useState<BypassQuestion | null>(null);
  const choose = useCallback(
    (keys: string[], title: string, ordinaryGroup = false) => {
      const current = getNodeDisplay(workflowId);
      const enabling = keys.every((key) => current.bypassed.includes(key));
      const next = changeBypass(current, keys, !enabling, ordinaryGroup);
      if (current === next) return;
      const commit = () => {
        // A delayed sheet close must neither undo a more recent bypass nor restore outdated pins.
        store().updateBypasses(workflowId, (display) =>
          display.bypassed === current.bypassed
            ? { ...display, bypassed: next.bypassed, bypassGroups: next.bypassGroups }
            : display,
        );
        if (getNodeDisplay(workflowId).bypassed !== next.bypassed) return;
        offer({
          key: 'bypass:' + JSON.stringify(keys),
          label: title + (enabling ? ' enabled' : ' bypassed'),
          undo: () =>
            store().updateBypasses(workflowId, (display) =>
              display.bypassed === next.bypassed
                ? { ...display, bypassed: current.bypassed, bypassGroups: current.bypassGroups }
                : display,
            ),
        });
      };
      if (enabling) return commit();
      const result = checkRunPrompt(withoutUiOnlyNodes(workflow), next, schema);
      setConfirm({ title, keys, result, workflow, commit, open: true });
    },
    [offer, schema, store, workflow, workflowId],
  );
  const bypassGroup = useCallback(
    (group: NodeGroup) => {
      const by = group.prefix && bypassKey(group.prefix);
      if (by) return choose([by], titleOf(by));
      choose(group.prefix ? [group.prefix] : group.members, group.name, !group.prefix);
    },
    [bypassKey, choose, titleOf],
  );

  const togglePin = useCallback(
    (id: string) => {
      if (!nodes.has(id)) return;
      store().togglePin(workflowId, id, pins);
      haptics.selection();
    },
    [nodes, pins, store, workflowId],
  );

  const runAction = useCallback(
    (key: string, action: NodeCardAction) => {
      if (!itemOf(key)) return;
      const by = bypassKey(key);
      if (action === 'enable' && by) {
        const group = groupOf(by);
        if (group) bypassGroup(group);
        else choose([by], titleOf(by));
      }
      if (action === 'bypass' && !by) choose([key], titleOf(key));
    },
    [itemOf, bypassKey, groupOf, bypassGroup, choose, titleOf],
  );

  const bypassOf = useCallback(
    (item: TreeItem): NodeCardState['bypass'] => {
      const by = bypassKey(item.id);
      if (!by) return undefined;
      const group = groupOf(by);
      if (by !== item.id || group) {
        const keyTitle = group?.name ?? titleOf(by);
        const line = 'Bypassed in ' + keyTitle;
        return { key: by, keyTitle, own: false, line: [{ text: line }], spoken: line, breaks: 0 };
      }
      if (!check) {
        const line = 'Skipped when queued';
        return { key: by, keyTitle: titleOf(by), own: true, line: [{ text: line }], spoken: line, breaks: 0 };
      }
      const dropped = check.dropped.filter((link) => link.bypass === by);
      const summary = summarizeBypass(check.passes[by] ?? [], dropped, { title: titleOf });
      return {
        key: by,
        keyTitle: titleOf(by),
        own: true,
        line: summary.line,
        spoken: summary.spoken,
        effect: summary.effect,
        breaks: dropped.length,
      };
    },
    [bypassKey, groupOf, check, titleOf],
  );
  const menuKey = typeof menu === 'string' ? menu : undefined;

  const cardValue = useMemo<NodeCardContextValue>(() => {
    const cache = new Map<string, NodeCardState | undefined>();
    return {
      state: (id) => {
        if (cache.has(id)) return cache.get(id);
        const item = nodes.get(id);
        let state: NodeCardState | undefined;
        if (item) {
          const bypass = bypassOf(item);
          const broken = check?.dropped
            .filter((link) => link.consumer === id)
            .map((link) => ({ input: link.input, required: link.required, source: titleOf(link.bypass) }));
          if (bypass || broken?.length || menuKey === id) {
            state = { bypass, broken: broken?.length ? broken : undefined, held: menuKey === id };
          }
        }
        cache.set(id, state);
        return state;
      },
      titleOf,
      openActions: (key) => openMenu(key),
      run: runAction,
    };
  }, [nodes, bypassOf, check, titleOf, menuKey, openMenu, runAction]);

  const value = useMemo<NodeDisplayValue>(
    () => ({
      workflowId,
      serverId,
      workflow,
      tree,
      flat,
      subgraphs,
      ctx,
      schema,
      groups,
      check,
      itemOf,
      bypassKey,
      titleOf,
      pins,
      togglePin,
      undo,
      menu,
      openMenu,
      groupOf,
      bypassGroup,
      restoreBypasses: () =>
        store().updateBypasses(workflowId, (display) =>
          display.bypassed.length ? { ...display, bypassed: [], bypassGroups: undefined } : display,
        ),
      runAction,
      bypassOf,
    }),
    [
      workflowId,
      serverId,
      workflow,
      tree,
      flat,
      subgraphs,
      ctx,
      schema,
      groups,
      check,
      itemOf,
      bypassKey,
      titleOf,
      pins,
      togglePin,
      undo,
      menu,
      openMenu,
      groupOf,
      bypassGroup,
      store,
      runAction,
      bypassOf,
    ],
  );

  return (
    <NodeDisplayContext.Provider value={value}>
      <NodeCardProvider value={cardValue}>{children}</NodeCardProvider>
      <BypassConfirmSheet
        open={!!confirm?.open && confirm.workflow === workflow}
        target={confirm}
        onClose={() => setConfirm((previous) => previous && { ...previous, open: false })}
      />
    </NodeDisplayContext.Provider>
  );
}
