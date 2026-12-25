import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke, type IconSize } from '@/constants/design-tokens';
import type { PortalIcon } from '@/constants/icons';

/** Paper bars share a plain hit target. A press gives feedback without a second background at rest. */
export function BarIcon({
  icon: Icon,
  label,
  onPress,
  disabled = false,
  danger = false,
  iconSize = t.icon.large,
  testID,
}: {
  icon: PortalIcon;
  label: string;
  onPress?: () => void;
  disabled?: boolean;
  danger?: boolean;
  iconSize?: IconSize;
  testID?: string;
}) {
  const c = useDesign();
  const size = t.height.touch;
  return (
    <PressSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? t.opacity.disabled : 1,
      }}
    >
      <Icon size={iconSize} color={danger ? c.danger : c.ink} strokeWidth={iconStroke(iconSize)} />
    </PressSurface>
  );
}

export function BarText({
  children,
  onPress,
  disabled = false,
  strong = false,
  testID,
}: {
  children: string;
  onPress?: () => void;
  disabled?: boolean;
  strong?: boolean;
  testID?: string;
}) {
  const c = useDesign();
  const size = t.height.touch;
  return (
    <PressSurface
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={children}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        height: size,
        paddingHorizontal: t.layout.related,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? t.opacity.disabled : 1,
      }}
    >
      <Copy numberOfLines={1} style={{ fontFamily: strong ? t.font.semibold : t.font.medium, color: c.ink }}>
        {children}
      </Copy>
    </PressSurface>
  );
}
