import { Menu, MenuItem } from '@/components/ui/menu';
import { Portal } from '@/components/ui/portal';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import type { PortalIcon } from '@/constants/icons';
import { MotiView } from 'moti';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';
import { ReduceMotion } from 'react-native-reanimated';
import { useMotionReduced } from './use-motion-reduced';
import { menuPlacement, type MenuAnchor } from './overlay-rules';
import { PressSurface } from './press-surface';
import { Copy, useDesign } from './primitives';

export type { MenuAnchor };

/** The one menu card: `menu.width` wide, an inset around 44-point rows, the card surface and a hairline. */
function useMenuCardStyle(): ViewStyle {
  const c = useDesign();
  return {
    width: t.menu.width,
    padding: t.menu.inset,
    borderRadius: t.radius.large,
    borderWidth: 1,
    borderColor: c.line,
    backgroundColor: c.card,
    shadowColor: c.media,
    ...t.menu.shadow,
  };
}

/**
 * The app's popover menu: a card of 44-point rows, `menu.width` wide, with
 * a hairline `line` outline. It eases a few points in from its anchor: down
 * from a control above it, up from one below.
 */
export function MenuCard({ children, from = 'above' }: { children: ReactNode; from?: 'above' | 'below' }) {
  const card = useMenuCardStyle();
  const reduced = useMotionReduced();
  // Moti records a mount only when it has an initial style. Never introduce a hidden
  // starting frame later if this menu first appeared while motion was disabled.
  const [initial] = useState(() =>
    reduced
      ? { opacity: 1, translateY: 0 }
      : { opacity: 0, translateY: from === 'above' ? -t.layout.status : t.layout.status },
  );
  return (
    <MotiView
      accessibilityRole="menu"
      accessibilityViewIsModal
      from={initial}
      animate={{ opacity: 1, translateY: 0 }}
      transition={{
        type: 'timing',
        duration: reduced ? 0 : t.motion.base,
        reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.Never,
      }}
      style={card}
    >
      {children}
    </MotiView>
  );
}

/** A menu row's glyph, label, optional muted line and optional count; red when the row destroys something. */
function MenuRowContent({
  icon: Icon,
  label,
  detail,
  detailTone = 'muted',
  meta,
  danger,
}: {
  icon: PortalIcon;
  label: string;
  detail?: string;
  detailTone?: 'muted' | 'warning';
  meta?: string | number;
  danger: boolean;
}) {
  const c = useDesign();
  const text = (
    <Copy size="section" style={{ flex: 1, color: danger ? c.danger : c.ink, fontWeight: '400' }}>
      {label}
    </Copy>
  );
  return (
    <>
      <Icon size={t.icon.control} color={danger ? c.danger : c.secondary} strokeWidth={iconStroke(t.icon.control)} />
      {detail ? (
        <View style={{ flex: 1, minWidth: 0, paddingVertical: t.layout.status }}>
          {text}
          <Copy size="metadata" style={{ color: detailTone === 'warning' ? c.warning : c.muted }}>
            {detail}
          </Copy>
        </View>
      ) : (
        text
      )}
      {meta !== undefined && (
        <Copy size="metadata" mono muted>
          {meta}
        </Copy>
      )}
    </>
  );
}

const rowStyle: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: t.layout.field,
  minHeight: t.height.touch,
  paddingHorizontal: t.layout.rowX,
  paddingVertical: 0,
  borderRadius: t.radius.control,
};

/**
 * A row of a MenuCard: glyph and label in a 44-point row, with an optional count at its end. `detail`
 * adds a muted line under the label saying what the row will do (in the warning colour when it
 * costs something); screen readers hear it as the hint.
 */
export function MenuAction({
  icon,
  label,
  detail,
  detailTone,
  meta,
  danger = false,
  disabled = false,
  onPress,
}: {
  icon: PortalIcon;
  label: string;
  detail?: string;
  detailTone?: 'muted' | 'warning';
  meta?: string | number;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <PressSurface
      accessibilityRole="menuitem"
      accessibilityLabel={label}
      accessibilityHint={detail}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      outerStyle={{ opacity: disabled ? t.opacity.disabled : 1 }}
      style={rowStyle}
    >
      <MenuRowContent icon={icon} label={label} detail={detail} detailTone={detailTone} meta={meta} danger={danger} />
    </PressSurface>
  );
}

/** A MenuCard's muted mono caption naming what the menu acts on: `#5 · LoraLoaderModelOnly`. */
export function MenuCaption({ children }: { children: string }) {
  return (
    <Copy
      mono
      muted
      size="metadata"
      numberOfLines={1}
      style={{ paddingHorizontal: t.layout.rowX, paddingVertical: t.layout.status }}
    >
      {children}
    </Copy>
  );
}

/** The `subtle` hairline between a MenuCard's groups. */
export function MenuSeparator() {
  const c = useDesign();
  return (
    <View
      style={{ height: 1, backgroundColor: c.subtle, marginVertical: t.layout.label, marginHorizontal: t.menu.inset }}
    />
  );
}

/**
 * A MenuCard in the app's overlay layer, standing on a point in the window: above the control that
 * opened it, or centred under a bar. It is drawn in the app, not in a native modal, so sheets opened
 * from it come up above it; a tap outside or Android back closes it.
 */
export function AnchoredMenu({
  open,
  anchor,
  onClose,
  children,
}: {
  open: boolean;
  anchor: MenuAnchor | null;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open || Platform.OS === 'web') return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => listener.remove();
  }, [open, onClose]);
  // Mounted only while open: a closed overlay can otherwise stay in the layer and take taps.
  if (!open || !anchor) return null;
  const placement = menuPlacement(anchor);
  return (
    <Portal isOpen>
      <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close menu"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <View pointerEvents="box-none" style={[{ position: 'absolute' }, placement.style]}>
          <MenuCard from={placement.from}>{children}</MenuCard>
        </View>
      </View>
    </Portal>
  );
}

export interface TriggerMenuEntry {
  key: string;
  label: string;
  icon: PortalIcon;
  danger?: boolean;
  onPress: () => void;
}

/**
 * The same MenuCard, placed by Gluestack's Menu next to its trigger in a native modal: for menus that
 * must open above a full-screen viewer or a form-sheet route, where the app's overlay layer lies
 * behind. Elsewhere use `AnchoredMenu`, or `NativeMenu` where the system draws it.
 */
export function TriggerMenu({
  entries,
  trigger,
  placement,
  isOpen,
  onClose,
}: {
  entries: TriggerMenuEntry[];
  trigger: ComponentProps<typeof Menu>['trigger'];
  placement: ComponentProps<typeof Menu>['placement'];
  /** Controlled opening, e.g. on a long press; omit to open on the trigger's press. */
  isOpen?: boolean;
  onClose?: () => void;
}) {
  const card = useMenuCardStyle();
  return (
    <Menu
      useRNModal
      placement={placement}
      offset={t.layout.label}
      isOpen={isOpen}
      onClose={onClose}
      trigger={trigger}
      style={card}
    >
      {entries.map(({ key, label, icon, danger = false, onPress }) => (
        <MenuItem key={key} textValue={label} onPress={onPress} style={rowStyle}>
          <MenuRowContent icon={icon} label={label} danger={danger} />
        </MenuItem>
      ))}
    </Menu>
  );
}
