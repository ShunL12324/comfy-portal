import { sourceMessage, type MissingSource } from '@/features/workflow/utils/run-prompt';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import * as Linking from 'expo-linking';
import { isLink } from '@/features/workflow/utils/apply-bypass';
import { AdaptiveKeyboardAwareScrollView } from '@/components/self-ui/adaptive-sheet-components';
import { Collapsible } from '@/components/ui/design-system/collapsible';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { usePageGutter } from '@/hooks/use-device-layout';
import { NodePin } from './run-node-list';
import { usePendingNode, useNodeForm } from '../node/common/node-form';
import { NodeDisclosure } from '../node/common/node-disclosure';
import { Action, Copy, Title, useDesign } from '@/components/ui/design-system/primitives';

import { designTokens as t } from '@/constants/design-tokens';
import { AlertCircle, MoreHorizontal, ChevronRight } from '@/constants/icons';
import NodeComponent from '@/features/comfy-node/components/node';
import { PromptWorkspace } from '@/features/comfy-node/components/prompt-focus/prompt-focus-context';
import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import type { TreeNodeItem } from '@/features/workflow/utils/node-tree';
import { inputSources } from '@/features/workflow/utils/run-nodes';
import { resolveInputSpec } from '@/services/node-schema';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNodeDisplayModel } from './node-display-provider';

export function NodeHeading({ id }: { id: string }) {
  const model = useNodeDisplayModel();
  const c = useDesign();
  const title = model.titleOf(id);
  return (
    <>
      <Title
        accessibilityRole="header"
        numberOfLines={2}
        style={[title.length > 14 ? t.card.title : t.node.header, { flex: 1, minWidth: 0 }]}
      >
        {title}
      </Title>
      {model.itemOf(id)?.kind === 'node' && (
        <>
          <NodePin id={id} title={title} header />
          <PressSurface
            testID="run-node-actions"
            feedback="wash"
            radius={t.radius.pill}
            accessibilityRole="button"
            accessibilityLabel="Node options"
            onPress={() => model.openMenu(id)}
            style={{ height: t.height.touch, width: t.height.touch, alignItems: 'center', justifyContent: 'center' }}
          >
            <MoreHorizontal size={t.icon.pinHeader} color={c.secondary} />
          </PressSurface>
        </>
      )}
    </>
  );
}

function Sources({ item, onOpen, editable }: { item: TreeNodeItem; onOpen: (id: string) => void; editable: boolean }) {
  const model = useNodeDisplayModel();
  const c = useDesign();
  const [show, setShow] = useState(false);
  const sources = inputSources(item.node);
  if (!sources.length) return null;
  const rows = (
    <View>
      {sources.map(({ source, ports }, i) => {
        const upstream = model.itemOf(source);
        const title = upstream ? model.titleOf(source) : 'Node unavailable';
        const labels = ports.map(({ input }) =>
          parameterLabel(input, resolveInputSpec(model.schema(item.node.class_type), input, item.node.inputs)),
        );
        const missing =
          !upstream ||
          source === item.id ||
          model.check?.dropped.some((link) => link.consumer === item.id && ports.some((p) => p.input === link.input));
        const hint = [...labels, missing ? 'Missing' : model.bypassKey(source) ? 'Via bypass' : null]
          .filter(Boolean)
          .join(' · ');
        return (
          <View
            key={source}
            style={i ? { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.subtle } : undefined}
          >
            <PressSurface
              testID={'run-input-' + ports[0].input}
              feedback="row"
              accessibilityRole="button"
              accessibilityLabel={title}
              accessibilityHint={hint}
              disabled={!upstream || source === item.id}
              onPress={() => upstream && source !== item.id && onOpen(source)}
              outerStyle={{ marginHorizontal: -t.layout.rowY }}
              style={{
                minHeight: t.node.row,
                paddingHorizontal: t.layout.rowY,
                flexDirection: 'row',
                alignItems: 'center',
                gap: t.layout.related,
              }}
            >
              <View style={{ flex: 1, gap: t.segments.gap }}>
                <Copy size="section" style={{ fontFamily: t.font.medium }}>
                  {title}
                </Copy>
                <Copy muted size="metadata">
                  {hint}
                </Copy>
              </View>
              {upstream && source !== item.id && <ChevronRight size={t.icon.control} color={c.muted} />}
            </PressSurface>
          </View>
        );
      })}
    </View>
  );
  if (!editable) return rows;
  return (
    <>
      <NodeDisclosure testID="run-input-sources" label="Input sources" open={show} onPress={() => setShow(!show)} />
      <Collapsible open={show}>{rows}</Collapsible>
    </>
  );
}

function MissingInputs({ title, problems }: { title: string; problems: MissingSource[] }) {
  const [open, setOpen] = useState(false);
  const c = useDesign();
  return (
    <View style={{ paddingBottom: t.layout.related, alignItems: 'flex-start' }}>
      {problems.map((link) => (
        <View key={link.input} style={{ flexDirection: 'row', gap: t.layout.related, alignItems: 'center' }}>
          <AlertCircle size={t.icon.micro} color={c.danger} />
          <Copy size="metadata" style={{ color: c.danger, flex: 1 }}>
            {sourceMessage(title, link)}
          </Copy>
        </View>
      ))}
      <Action testID="node-report" kind="text" onPress={() => setOpen(true)}>
        Report issue
      </Action>
      <Sheet title="Report issue" stackBehavior="push" open={open} onClose={() => setOpen(false)}>
        <Title>{title}</Title>
        <Copy muted>{sourceMessage(title, problems[0])}</Copy>
        <SheetActions onCancel={() => setOpen(false)}>
          <Action
            kind="primary"
            fill
            onPress={() => {
              setOpen(false);
              void Linking.openURL('https://github.com/ShunL12324/comfy-portal/issues/new/choose');
            }}
          >
            Open GitHub
          </Action>
        </SheetActions>
      </Sheet>
    </View>
  );
}

export function RunNodeEditor({
  id,
  onOpen,
  sharedImageId,
  bottomInset,
  onHeight,
}: {
  id: string;
  onOpen: (id: string) => void;
  sharedImageId?: string;
  bottomInset: number;
  onHeight?: (value: number) => void;
}) {
  const model = useNodeDisplayModel();
  const item = model.itemOf(id);
  const form = useNodeForm();
  const pending = usePendingNode(form);
  const gutter = usePageGutter();
  const node = item?.kind === 'node' ? (pending?.node ?? item.node) : undefined;
  const missing = model.check?.missing.filter((link) => link.consumer === id) ?? [];
  const editable = Object.values(node?.inputs ?? {}).some((value) => !isLink(value));
  return (
    <View style={{ flex: 1 }}>
      <AdaptiveKeyboardAwareScrollView
        bottomOffset={bottomInset}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onContentSizeChange={(_, height) => onHeight?.(height)}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingTop: t.layout.related,
          paddingBottom: bottomInset + t.layout.status,
        }}
      >
        {item?.kind !== 'node' || !node ? (
          <Copy muted>This node is no longer in the workflow.</Copy>
        ) : (
          <View>
            {!!missing.length && <MissingInputs title={model.titleOf(id)} problems={missing} />}
            {!editable && (
              <Copy muted size="label" style={{ paddingVertical: t.layout.field }}>
                No editable inputs.
              </Copy>
            )}
            {(editable || model.bypassKey(node.id)) && (
              <PromptWorkspace>
                <NodeComponent
                  key={id}
                  node={node}
                  serverId={model.serverId}
                  workflowId={model.workflowId}
                  sharedImageId={sharedImageId}
                />
              </PromptWorkspace>
            )}
            <Sources key={id} item={item} onOpen={onOpen} editable={editable} />
          </View>
        )}
      </AdaptiveKeyboardAwareScrollView>
    </View>
  );
}
