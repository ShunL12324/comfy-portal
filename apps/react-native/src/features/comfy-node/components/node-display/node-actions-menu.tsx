import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { MessageCircle, Pencil, Play, Route, type PortalIcon } from '@/constants/icons';
import type { NodeGroup } from '@/features/workflow/utils/node-browser';
import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useNodeDisplayModel, type NodeDisplayValue } from './node-display-provider';

export function bypassOption(model: NodeDisplayValue, target: string | NodeGroup) {
  if (typeof target !== 'string') {
    const parent = target.prefix && model.bypassKey(target.prefix);
    const enabled = target.prefix ? !parent : !target.members.every((key) => model.bypassKey(key));
    const name = parent && parent !== target.prefix ? model.titleOf(parent) : target.prefix ? 'subgraph' : 'group';
    return {
      label: (enabled ? 'Bypass ' : 'Enable ') + name,
      icon: enabled ? Route : Play,
      run: () => model.bypassGroup(target),
    };
  }
  const by = model.bypassKey(target);
  const group = by && model.groupOf(by);
  const owner = group ? group.name : by && target !== by ? model.titleOf(by) : '';
  return {
    label: by ? ('Enable ' + owner).trim() : 'Bypass',
    icon: by ? Play : Route,
    run: () => model.runAction(target, by ? 'enable' : 'bypass'),
  };
}

type Option = { label: string; icon: PortalIcon; run: () => void };

export function NodeActionsMenu({
  onEdit,
  onAsk,
  editing,
}: {
  onEdit: (id: string) => void;
  onAsk: (id: string) => void;
  editing?: string;
}) {
  const c = useDesign();
  const model = useNodeDisplayModel();
  const { menu, openMenu } = model;
  const next = useRef<(() => void) | null>(null);
  const id = typeof menu === 'string' ? menu : null;
  const missing = !!id && !model.itemOf(id);
  const actions: Option[] = menu && !missing ? [bypassOption(model, menu)] : [];
  if (id && !missing) {
    if (id !== editing) actions.unshift({ icon: Pencil, label: 'Edit node', run: () => onEdit(id) });
    actions.push({ icon: MessageCircle, label: 'Ask assistant', run: () => onAsk(id) });
  }
  return (
    <Sheet
      open={!!menu && !missing}
      stackBehavior="push"
      title={typeof menu === 'string' ? model.titleOf(menu) : (menu?.name ?? '')}
      onClose={() => openMenu(null)}
      onDismiss={() => {
        const action = next.current;
        next.current = null;
        action?.();
      }}
    >
      {actions.map(({ label, icon: Icon, run }, i) => (
        <View
          key={label}
          style={i ? { borderTopColor: c.subtle, borderTopWidth: StyleSheet.hairlineWidth } : undefined}
        >
          <PressSurface
            feedback="row"
            accessibilityRole="button"
            accessibilityLabel={label}
            testID={'node-action-' + i}
            onPress={() => {
              if (next.current) return;
              next.current = run;
              openMenu(null);
            }}
            outerStyle={{ marginHorizontal: -t.layout.rowY }}
            style={{
              paddingHorizontal: t.layout.rowY,
              minHeight: t.height.field,
              flexDirection: 'row',
              alignItems: 'center',
              gap: t.layout.field,
            }}
          >
            <Icon size={t.icon.large} color={c.secondary} />
            <Copy style={{ fontFamily: t.font.medium, flex: 1 }}>{label}</Copy>
          </PressSurface>
        </View>
      ))}
    </Sheet>
  );
}
