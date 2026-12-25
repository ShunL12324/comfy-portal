import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronRight, ExternalLink, type PortalIcon } from '@/constants/icons';
import type { ThemePreference } from '@/store/theme';

interface Props {
  title: string;
  compact?: boolean;
  onPress: () => void;
  value?: string;
  icon?: PortalIcon;
  mode?: ThemePreference;
  warning?: boolean;
  external?: boolean;
  disabled?: boolean;
  testID?: string;
}

/** One button per row. Reading the current value or changing its mode keeps the same icon mounted. */
export function SettingsRow({
  title,
  compact = false,
  onPress,
  value,
  icon: Icon,
  mode,
  warning,
  external,
  disabled,
  testID,
}: Props) {
  const c = useDesign();
  const End = external ? ExternalLink : ChevronRight;
  return (
    <PressSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={value ? `${title}, ${value}` : title}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      feedback="wash"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.field + t.layout.badgeY,
        minHeight: compact ? t.height.action + 1 : t.height.action + t.layout.label,
        paddingHorizontal: t.layout.inset,
        paddingVertical: t.layout.rowY,
      }}
    >
      {Icon && (
        <Icon mode={mode} size={t.icon.pinHeader} strokeWidth={iconStroke(t.icon.pinHeader)} color={c.secondary} />
      )}
      <Copy style={{ flex: 1, fontFamily: t.font.medium, color: disabled ? c.muted : c.ink }}>{title}</Copy>
      {!!value && (
        <Copy
          size="label"
          numberOfLines={2}
          style={{ maxWidth: compact ? '58%' : '53%', textAlign: 'right', color: warning ? c.danger : c.secondary }}
        >
          {value}
        </Copy>
      )}
      {!disabled && <End size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} color={c.muted} />}
    </PressSurface>
  );
}
