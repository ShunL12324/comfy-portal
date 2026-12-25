import { EmptyState } from '@/components/self-ui/empty-state';
import { Collapsible, DisclosureChevron } from '@/components/ui/design-system/collapsible';
import { useRowTransitions } from '@/components/ui/design-system/motion';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { TransitionView } from '@/components/ui/design-system/transition-view';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronRight, MoreHorizontal, Pin, PinFilled } from '@/constants/icons';
import { useGenerationNodeRun } from '@/features/generation/context/generation-context';
import { fixedSeedSource } from '@/features/workflow/stores/editor-graph';
import { useSeedModeStore } from '@/features/workflow/stores/seed-mode-store';
import { seedModeKey, seedInputs } from '@/features/workflow/utils/seed-control';
import { matchingNodes, type NodeGroup } from '@/features/workflow/utils/node-browser';
import { type TreeItem, type TreeNodeItem } from '@/features/workflow/utils/node-tree';
import { runNodeSummary } from '@/features/workflow/utils/run-nodes';
import { usePageGutter } from '@/hooks/use-device-layout';
import { haptics } from '@/utils/haptics';
import { useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { CardPressLayer } from './card-press-layer';
import { useNodeDisplayModel } from './node-display-provider';
import { useNodeListPosition, type NodeListPosition } from './use-node-list-position';

const hit = { width: t.height.touch, height: t.height.touch, alignItems: 'center', justifyContent: 'center' } as const;

export function NodePin({ id, title, header = false }: { id: string; title: string; header?: boolean }) {
  const model = useNodeDisplayModel();
  const c = useDesign();
  const reduced = useMotionReduced();
  const active = model.pins.includes(id);
  const size = header ? t.icon.pinHeader : t.icon.pin;
  return (
    <PressSurface
      testID={header ? 'run-node-pin' : 'run-node-pin-' + id}
      accessibilityRole="button"
      accessibilityLabel={(active ? 'Unpin ' : 'Pin ') + (header ? 'node' : title)}
      accessibilityState={{ selected: active }}
      accessibilityHint={active ? 'Removes from the editing page' : 'Keeps on the editing page'}
      feedback="wash"
      radius={t.radius.pill}
      style={hit}
      onPress={() => model.togglePin(id)}
    >
      <View pointerEvents="none">
        <TransitionView animate={{ opacity: active ? 0 : 1 }} transition={{ duration: reduced ? 0 : t.motion.fast }}>
          <Pin size={size} color={c.muted} strokeWidth={iconStroke(size)} />
        </TransitionView>
        <TransitionView
          testID={header ? undefined : 'node-pin-fill-' + id}
          style={StyleSheet.absoluteFill}
          animate={{ opacity: active ? 1 : 0, scale: active || reduced ? 1 : 0.75 }}
          transition={{ duration: reduced ? 0 : t.motion.fast, easing: active ? 'enter' : 'exit' }}
        >
          <PinFilled size={size} color={c.ink} />
        </TransitionView>
      </View>
    </PressSurface>
  );
}

/** The home row and its matching row in Nodes share the source, title and seed mode. */
export function NodeRow({
  item,
  onOpen,
  preview,
}: {
  item: TreeItem;
  onOpen: (id: string) => void;
  preview?: { singleLine: boolean; changed: boolean };
}) {
  const c = useDesign();
  const model = useNodeDisplayModel();
  const run = useGenerationNodeRun();
  const title = model.titleOf(item.id);
  const skip = model.bypassOf(item);
  const warning =
    !skip &&
    (model.check?.missing.some((link) => link.consumer === item.id) ||
      model.check?.blocking.some((link) => link.consumer === item.id));
  const seed =
    item.kind === 'node' && seedInputs(item.node).find(({ input }) => typeof item.node.inputs?.[input] === 'number');
  const mode = useSeedModeStore((state) =>
    seed ? state.modes[model.workflowId]?.[seedModeKey(item.id, seed.input)] : undefined,
  );
  if (item.kind !== 'node') return null;
  const random = seed && (mode ?? (seed.defaultRandom && !fixedSeedSource(model.workflowId)));
  const active = !skip && run.status === 'generating' && run.currentNodeId === item.id;
  const details = runNodeSummary(item.node, { title, random, brief: true });
  const summary = skip
    ? skip.own
      ? 'Bypassed'
      : 'Bypassed in ' + skip.keyTitle
    : warning
      ? 'Missing input'
      : active
        ? 'Generating'
        : details;
  const hint = skip?.spoken ?? (active || warning ? summary : runNodeSummary(item.node, { title, random }));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
      <View style={{ flex: 1 }}>
        <CardPressLayer
          kind="node"
          id={item.id}
          testID={'run-' + (preview ? 'pin' : 'node') + '-' + item.id}
          label={title}
          hint={preview?.changed ? 'Edited. ' + hint : hint}
          bypassed={!!skip}
          enableTarget={skip && !skip.own ? skip.keyTitle : undefined}
          onPress={() => onOpen(item.id)}
          onLongPress={() => model.openMenu(item.id)}
          onAction={(action) => model.runAction(item.id, action)}
        />
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: summary ? t.node.row : t.node.short,
            gap: t.layout.related,
            paddingVertical: preview ? (preview.singleLine ? t.print.rowTiny : t.print.rowY) : t.layout.rowY,
            paddingHorizontal: preview ? t.layout.badgeY : t.layout.rowY,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: preview ? t.layout.label : t.segments.gap }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
              <Copy
                size="section"
                numberOfLines={preview ? 1 : 2}
                style={{
                  flexShrink: 1,
                  fontFamily: preview ? t.font.semibold : t.font.medium,
                  ...(preview && { lineHeight: t.print.rowLeading, letterSpacing: -0.43 }),
                  color: skip ? c.secondary : c.ink,
                }}
              >
                {title}
              </Copy>
              {preview?.changed && (
                <Copy size="metadata" muted>
                  Edited
                </Copy>
              )}
            </View>
            {!!summary && (
              <Copy
                size={preview ? 'label' : 'metadata'}
                numberOfLines={preview && !preview.singleLine && typeof item.node.inputs?.text === 'string' ? 2 : 1}
                style={{
                  color: warning || skip ? c.warning : active ? c.tint : c.secondary,
                  fontVariant: ['tabular-nums'],
                  ...(preview && { lineHeight: t.print.rowLeading, letterSpacing: -0.2 }),
                }}
              >
                {summary}
              </Copy>
            )}
          </View>
          {preview && <ChevronRight size={t.icon.control} color={c.muted} strokeWidth={iconStroke(t.icon.control)} />}
        </View>
      </View>
      {!preview && <NodePin id={item.id} title={title} />}
    </View>
  );
}

// Short sections reveal in place, including nested subgraphs. Large sections
// use the same disclosure but let FlatList recycle the individual rows.
const INLINE_LIMIT = 10;
type Entry = { key: string; depth: number } & (
  { kind: 'node'; item: TreeNodeItem } | { kind: 'group'; group: NodeGroup; divider: boolean }
);
const row = (item: TreeNodeItem, depth: number): Entry => ({ kind: 'node', key: 'node:' + item.id, depth, item });
function sections(groups: NodeGroup[], path: string[], depth = 0): Entry[] {
  const result: Entry[] = [];
  groups.forEach((group, i) => {
    result.push({ key: group.key, kind: 'group', group, depth, divider: !depth && i > 0 });
    if (path[depth] === group.key && group.members.length > INLINE_LIMIT) {
      result.push(...group.rows.map((item) => row(item, depth + 1)), ...sections(group.children, path, depth + 1));
    }
  });
  return result;
}
type GroupActions = {
  path: string[];
  toggle: (group: NodeGroup, depth: number, header: View | null) => void;
  onOpen: (id: string) => void;
};
function GroupRow({ group, depth, path, toggle, onOpen }: { group: NodeGroup; depth: number } & GroupActions) {
  const model = useNodeDisplayModel();
  const c = useDesign();
  const ref = useRef<View>(null);
  const open = path[depth] === group.key;
  const skipped = group.members.every((id) => model.bypassKey(id));
  const options = () => {
    haptics.light();
    model.openMenu(group);
  };
  return (
    <>
      <View ref={ref} collapsable={false} style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
        <PressSurface
          testID={'run-group-' + (group.prefix ?? group.name)}
          outerStyle={{ flex: 1 }}
          feedback="wash"
          radius={t.radius.control}
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          aria-expanded={open}
          accessibilityHint="Long press for group actions"
          accessibilityLabel={[group.name, skipped && 'Bypassed'].filter(Boolean).join(', ')}
          accessibilityActions={[{ name: 'activate' }, { name: 'showMenu', label: 'Group actions' }]}
          onAccessibilityAction={({ nativeEvent: { actionName } }) =>
            actionName === 'activate' ? toggle(group, depth, ref.current) : options()
          }
          onPress={() => toggle(group, depth, ref.current)}
          onLongPress={options}
          style={{
            minHeight: t.node.group,
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.related,
            paddingHorizontal: t.layout.rowY,
          }}
        >
          <DisclosureChevron open={open} />
          <View style={{ flex: 1, paddingVertical: t.layout.related, gap: t.segments.gap }}>
            <Copy size={depth ? 'section' : 'heading'} numberOfLines={2} style={{ fontFamily: t.font.medium }}>
              {group.name}
            </Copy>
            {skipped && (
              <Copy size="metadata" style={{ color: c.warning }}>
                Bypassed
              </Copy>
            )}
          </View>
        </PressSurface>
        {open && (
          <PressSurface
            testID={'run-group-options-' + (group.prefix ?? group.name)}
            accessibilityRole="button"
            accessibilityLabel={'Options for ' + group.name}
            onPress={() => model.openMenu(group)}
            feedback="wash"
            radius={t.radius.pill}
            style={hit}
          >
            <MoreHorizontal size={t.icon.pin} color={c.secondary} />
          </PressSurface>
        )}
      </View>
      {group.members.length <= INLINE_LIMIT && (
        <Collapsible open={open}>
          <View style={{ paddingLeft: depth < 3 ? t.node.indent : 0, paddingBottom: t.layout.related }}>
            {group.rows.map((item) => (
              <NodeRow key={item.id} item={item} onOpen={onOpen} />
            ))}
            {group.children.map((child) => (
              <GroupRow key={child.key} group={child} depth={depth + 1} path={path} toggle={toggle} onOpen={onOpen} />
            ))}
          </View>
        </Collapsible>
      )}
    </>
  );
}

export function RunNodeList({
  query,
  onClear,
  onOpen,
  bottomInset,
  position,
}: {
  query: string;
  onClear: () => void;
  onOpen: (id: string) => void;
  bottomInset: number;
  position?: NodeListPosition;
}) {
  const { flat, groups, ctx, titleOf, subgraphs } = useNodeDisplayModel();
  const c = useDesign();
  const gutter = usePageGutter();
  const [{ path, movingRows }, setGroup] = useState({ path: position?.path ?? [], movingRows: false });
  const needle = query.trim().toLowerCase();
  const entries = useMemo(() => {
    const rows = flat.flatMap(({ item }) => (item.kind === 'node' ? [item] : []));
    if (needle) return matchingNodes(rows, ctx, needle, titleOf).map((item) => row(item, 0));
    if (!subgraphs.size && (rows.length <= 8 || groups.length === 1)) return rows.map((item) => row(item, 0));
    return sections(groups, path);
  }, [flat, ctx, groups, needle, path, subgraphs, titleOf]);
  const { layout } = useRowTransitions();
  const { list, panel, reveal, scroll } = useNodeListPosition<Entry>({
    page: needle ? '?search' : '',
    query: needle,
    bottomInset,
    position,
  });
  const toggle: GroupActions['toggle'] = (group, depth, header) => {
    haptics.selection();
    const next = path.slice(0, depth);
    if (path[depth] !== group.key) {
      reveal(header);
      next.push(group.key);
    }
    const virtual = entries.some(
      (entry) => entry.kind === 'group' && path[entry.depth] === entry.key && entry.group.members.length > INLINE_LIMIT,
    );
    position?.remember(next);
    setGroup({ path: next, movingRows: virtual || group.members.length > INLINE_LIMIT });
  };
  return (
    <View ref={panel} collapsable={false} testID="run-node-panel" style={{ flex: 1 }}>
      <Animated.FlatList
        testID="run-node-list"
        ref={list}
        data={entries}
        keyExtractor={(entry) => entry.key}
        itemLayoutAnimation={!needle && movingRows ? layout : undefined}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        {...scroll}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={5}
        contentContainerStyle={{
          paddingHorizontal: gutter - t.layout.rowY,
          paddingTop: t.layout.rowY,
          paddingBottom: bottomInset + t.layout.section,
        }}
        renderItem={({ item: entry }) => (
          <View style={{ marginLeft: Math.min(entry.depth, 3) * t.node.indent }}>
            {entry.kind === 'node' ? (
              <NodeRow item={entry.item} onOpen={onOpen} />
            ) : (
              <>
                {entry.divider && (
                  <View
                    style={{ height: t.segments.edge, marginHorizontal: t.layout.rowY, backgroundColor: c.subtle }}
                  />
                )}
                <GroupRow group={entry.group} depth={entry.depth} path={path} toggle={toggle} onOpen={onOpen} />
              </>
            )}
          </View>
        )}
        ListEmptyComponent={
          needle ? (
            <EmptyState
              title="No matching nodes"
              action={
                <PressSurface accessibilityRole="button" onPress={onClear} style={hitClear}>
                  <Copy size="label" style={{ fontFamily: t.font.semibold }}>
                    Clear search
                  </Copy>
                </PressSurface>
              }
            />
          ) : (
            <EmptyState title="No nodes">This workflow has no editable nodes.</EmptyState>
          )
        }
      />
      {bottomInset > 0 && (
        <View
          pointerEvents="none"
          style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: bottomInset, backgroundColor: c.card }}
        />
      )}
    </View>
  );
}
const hitClear = { minHeight: t.height.touch, justifyContent: 'center' } as const;
