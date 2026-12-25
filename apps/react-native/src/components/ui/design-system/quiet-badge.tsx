import { Badge } from '@/components/ui/badge';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import type { PortalIcon } from '@/constants/icons';
import { Copy, useDesign } from './primitives';

/**
 * The one badge (style-audit decision 6.2): a word in sentence case on a fine edge, small corners and the shared
 * 6/2 insets, for where a thing comes from (Template build) and a state it is in (Bypassed, Limited support).
 * Never caps, letters or a fill colour; `warning` only when the state needs the user (a bypass that breaks
 * links), and then the word, its glyph and the edge say it together.
 */
export function QuietBadge({
  label,
  tone,
  icon: Icon,
  testID,
}: {
  label: string;
  tone?: 'warning';
  icon?: PortalIcon;
  testID?: string;
}) {
  const c = useDesign();
  const color = tone === 'warning' ? c.warning : c.muted;
  return (
    <Badge
      testID={testID}
      variant="outline"
      style={{
        gap: t.layout.label,
        paddingHorizontal: t.layout.badgeX,
        paddingVertical: t.layout.badgeY,
        borderRadius: t.radius.small,
        borderColor: tone === 'warning' ? c.warning : c.subtle,
        backgroundColor: 'transparent',
        flexShrink: 0,
      }}
    >
      {Icon ? <Icon size={t.icon.micro} strokeWidth={iconStroke(t.icon.micro)} color={color} /> : null}
      <Copy size="metadata" numberOfLines={1} style={{ color }}>
        {label}
      </Copy>
    </Badge>
  );
}
