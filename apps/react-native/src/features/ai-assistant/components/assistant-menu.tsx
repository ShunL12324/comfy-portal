import { CloseButton } from '@/components/ui/design-system/close-button';
import { BarIcon } from '@/components/ui/design-system/bar-actions';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { MenuAction, MenuSeparator } from '@/components/ui/design-system/popover-menu';
import { AppBar } from '@/components/layout/app-bar';
import { designTokens as t } from '@/constants/design-tokens';
import {
  ChevronDown,
  History,
  Info,
  SquarePen,
  Settings,
  Layers,
  SquareTerminal,
  Trash2,
  type PortalIcon,
} from '@/constants/icons';
import { useRef, useState } from 'react';
import { Keyboard, View, useWindowDimensions } from 'react-native';
import { AssistantHelp } from './assistant-help';

type Command = () => void;
interface Props {
  onClose: Command;
  onHistory: Command;
  onNew: Command;
  onSettings: Command;
  onCompact?: Command;
  onReset?: Command;
  onClear?: Command;
  onDelete?: Command;
  allowSandbox?: boolean;
}

/** Commit one choice only after the menu has let go of its presentation layer. */
export function AssistantMenu({
  onClose,
  onHistory,
  onNew,
  onSettings,
  onCompact,
  onReset,
  onClear,
  onDelete,
  allowSandbox,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const c = useDesign();
  const [menu, setMenu] = useState(false);
  const [help, setHelp] = useState(false);
  const pending = useRef<Command | undefined>(undefined);
  const item = (label: string, icon: PortalIcon, run?: Command, danger = false) => (
    <MenuAction
      label={label}
      icon={icon}
      danger={danger}
      disabled={!run}
      onPress={() => {
        if (!menu || pending.current || !run) return;
        pending.current = run;
        setMenu(false);
      }}
    />
  );
  const expanded = width >= 318 * fontScale;
  return (
    <>
      <AppBar
        title="Assistant"
        testID="agent-bar"
        centerTitle
        leadingElement={
          <View style={{ minWidth: expanded ? t.height.touch * 2 : t.height.touch, alignItems: 'flex-start' }}>
            <CloseButton bare label="Close assistant" testID="agent-bar-back" onPress={onClose} />
          </View>
        }
        titleElement={
          <PressSurface
            testID="agent-title-menu"
            accessibilityRole="button"
            accessibilityLabel="Conversation menu"
            style={{
              maxWidth: '100%',
              flexDirection: 'row',
              alignItems: 'center',
              gap: t.layout.label,
              minHeight: t.height.touch,
            }}
            onPress={() => {
              Keyboard.dismiss();
              setMenu(true);
            }}
          >
            <Copy numberOfLines={1} size="heading" style={{ fontFamily: t.font.titleSemibold, flexShrink: 1 }}>
              Assistant
            </Copy>
            <ChevronDown size={t.icon.small} color={c.secondary} />
          </PressSurface>
        }
        rightElement={
          <Row style={{ gap: 0 }}>
            <BarIcon icon={History} label="Conversations" testID="agent-history" onPress={onHistory} />
            {expanded && <BarIcon icon={SquarePen} label="New conversation" testID="agent-new" onPress={onNew} />}
          </Row>
        }
      />
      <Sheet
        title="Assistant"
        open={menu}
        onClose={() => setMenu(false)}
        stackBehavior="push"
        onDismiss={() => {
          const action = pending.current;
          pending.current = undefined;
          action?.();
        }}
      >
        <View>
          {item('AI settings', Settings, onSettings)}
          {item('How it works', Info, () => setHelp(true))}
          {onCompact && item('Compact context', Layers, onCompact)}
          {allowSandbox && item('Reset sandbox', SquareTerminal, onReset)}
          {(onClear || onDelete) && <MenuSeparator />}
          {onClear && item('Clear conversation', Trash2, onClear, true)}
          {onDelete && item('Delete conversation', Trash2, onDelete, true)}
        </View>
      </Sheet>
      <AssistantHelp open={help} onClose={() => setHelp(false)} />
    </>
  );
}
