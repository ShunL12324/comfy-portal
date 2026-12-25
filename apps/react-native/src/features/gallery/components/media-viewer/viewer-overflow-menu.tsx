import { GlassScope } from '@/components/ui/design-system/glass';
import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { designTokens as t, iconStroke, type DesignMode } from '@/constants/design-tokens';
import { MoreHorizontal } from '@/constants/icons';
import { useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { WorkAction, WorkOption } from './work-actions';

function Actions({ entries, choose }: { entries: readonly WorkOption[]; choose: (key: WorkAction) => void }) {
  const c = useDesign();
  return (
    <View>
      {entries.map(({ key, label, icon: Icon, destructive }, index) => (
        <PressSurface
          key={key}
          testID={`work-action-${key}`}
          onPress={() => choose(key)}
          accessibilityLabel={label}
          accessibilityRole="button"
          style={{
            minHeight: t.height.field,
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.field,
            borderTopWidth: index ? StyleSheet.hairlineWidth : 0,
            borderTopColor: c.subtle,
            paddingVertical: t.layout.related,
          }}
        >
          <Icon
            size={t.icon.large}
            color={destructive ? c.danger : c.secondary}
            strokeWidth={iconStroke(t.icon.large)}
          />
          <Copy style={{ color: destructive ? c.danger : c.ink, flex: 1 }}>{label}</Copy>
        </PressSurface>
      ))}
    </View>
  );
}

/** The sheet lives inside the presenting native root. Keep the selected item
 * bound through dismissal, including a late second output or a library edit. */
export function ViewerOverflowMenu({
  entries,
  disabled,
  onSelect,
  mode,
  title,
  label = 'More actions',
  testID = 'work-actions',
  subject,
  onEngage,
  ready,
  onShowing,
}: {
  entries: readonly WorkOption[];
  disabled?: boolean;
  onSelect: (key: WorkAction) => void;
  mode?: DesignMode;
  title: string;
  label?: string;
  testID?: string;
  subject: string;
  onEngage?: () => void;
  ready?: () => boolean;
  onShowing?: (open: boolean) => void;
}) {
  const c = useDesign();
  const [open, setOpen] = useState(false);
  const selected = useRef<WorkAction | undefined>(undefined);
  const live = useRef(false);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      selected.current = undefined;
      onShowing?.(false);
    };
  }, [onShowing, subject]);
  const press = usePressTarget(
    subject,
    disabled
      ? undefined
      : () => {
          onShowing?.(true);
          setOpen(true);
        },
    ready,
    onEngage,
  );
  const sheet = (
    <Sheet
      title={title}
      open={open}
      stackBehavior="push"
      onClose={() => setOpen(false)}
      onDismiss={() => {
        onShowing?.(false);
        const action = selected.current;
        selected.current = undefined;
        if (action && live.current && !disabled && entries.some((row) => row.key === action)) onSelect(action);
      }}
    >
      <Actions
        entries={entries}
        choose={(key) => {
          if (selected.current || !open) return;
          selected.current = key;
          setOpen(false);
        }}
      />
    </Sheet>
  );
  return (
    <>
      <PressSurface
        {...press}
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={disabled}
        radius={t.radius.pill}
        style={{
          width: t.height.touch,
          height: t.height.touch,
          alignItems: 'center',
          justifyContent: 'center',
          opacity: disabled ? t.opacity.disabled : 1,
        }}
      >
        <MoreHorizontal size={t.icon.large} color={c.ink} strokeWidth={iconStroke(t.icon.large)} />
      </PressSurface>
      {mode ? <GlassScope mode={mode}>{sheet}</GlassScope> : sheet}
    </>
  );
}
