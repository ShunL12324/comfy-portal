import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { IdentityTile } from '@/components/ui/design-system/sheet-content';
import { View } from '@/components/ui/view';
import type { PortalIcon } from '@/constants/icons';
import type { ReactNode } from 'react';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';

interface EmptyStateProps {
  /** A short line admitting there is nothing here: "No servers yet". */
  title?: string;
  /** What to do about it. */
  children?: ReactNode;
  /**
   * The page's own glyph, in the shared 44-point identity tile, for an empty page. Leave it out for a search or
   * filter with no matches, a new conversation and anything inside a sheet: those are text only.
   */
  icon?: PortalIcon;
  /** A quieter final line, such as where the add control is. */
  hint?: string;
  /** The way forward: the primary action, or Clear search for an empty result. */
  action?: ReactNode;
  /**
   * `center` fills the space it is given and sits at its optical centre, for an
   * empty collection. `message` is a short, untiled response in a scrolling panel.
   * `top` is a left-aligned note under whatever precedes it.
   */
  align?: 'center' | 'top' | 'message';
  testID?: string;
}

/**
 * What a list looks like when it has nothing in it: where you are and what to do next. Every empty
 * collection uses this, so the tile, copy and spacing land in the same place on every tab. The tile is
 * decorative (hidden from assistive tech); title, line, hint and action read in that order.
 */
export function EmptyState({ title, children, icon, hint, action, align = 'top', testID }: EmptyStateProps) {
  if (align === 'message')
    return (
      <Message icon={icon} title={title} action={action} testID={testID}>
        {children}
      </Message>
    );
  const centered = align === 'center';
  const text = centered ? ({ alignSelf: 'stretch', textAlign: 'center' } as const) : undefined;
  const tile = icon ? (
    <View style={{ paddingBottom: t.layout.field }}>
      <IdentityTile icon={icon} />
    </View>
  ) : null;
  const copy = (
    <View style={{ alignSelf: 'stretch', alignItems: centered ? 'center' : 'flex-start', gap: t.layout.related }}>
      {title ? (
        <Copy size="section" style={text}>
          {title}
        </Copy>
      ) : null}
      {children ? (
        <Copy muted style={text}>
          {children}
        </Copy>
      ) : null}
      {hint ? (
        <Copy muted size="metadata" style={text}>
          {hint}
        </Copy>
      ) : null}
      {action ? <View style={{ paddingTop: t.layout.related }}>{action}</View> : null}
    </View>
  );
  if (!centered) {
    return (
      <View testID={testID} style={{ paddingVertical: t.layout.inset, alignItems: 'flex-start' }}>
        {tile}
        {copy}
      </View>
    );
  }
  // The top of the block (the tile, or the first line when there is none), not its middle, sits at the
  // optical centre (2:3 above/below), so it lands at the same height on every tab however long the copy runs.
  return (
    <View testID={testID} style={{ flex: 1, alignItems: 'center', paddingHorizontal: t.layout.inset }}>
      <View style={{ flex: 2 }} />
      {tile}
      <View style={{ flex: 3, alignSelf: 'stretch' }}>{copy}</View>
    </View>
  );
}

function Message({ icon: Icon, title, action, children, testID }: EmptyStateProps) {
  const c = useDesign();
  return (
    <View
      testID={testID}
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: t.message.height,
        gap: t.message.gap,
        paddingHorizontal: t.message.paddingX,
        paddingVertical: t.message.paddingY,
      }}
    >
      {Icon && <Icon size={t.icon.message} color={c.muted} strokeWidth={iconStroke(t.icon.message)} />}
      {title && (
        <Copy
          accessibilityRole="header"
          style={{ ...t.message.title, fontFamily: t.font.semibold, textAlign: 'center' }}
        >
          {title}
        </Copy>
      )}
      {children && (
        <Copy muted size="label" style={{ textAlign: 'center', maxWidth: t.message.measure }}>
          {children}
        </Copy>
      )}
      {action && <View style={{ maxWidth: '100%', paddingTop: t.layout.label }}>{action}</View>}
    </View>
  );
}
