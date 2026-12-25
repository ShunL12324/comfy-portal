import React from 'react';
import { AlertCircle, AlertTriangle, Info, type PortalIcon } from '@/constants/icons';
import { designTokens as t } from '@/constants/design-tokens';
import { View } from '@/components/ui/view';
import { Action, Copy, Row, StateIcon, useDesign } from './primitives';

export type NoticeTone = 'danger' | 'warning' | 'info';

const TONE_ICON: Record<NoticeTone, PortalIcon> = { danger: AlertCircle, warning: AlertTriangle, info: Info };

/** Place notices directly on a sheet or in a grouped card on the page. */
export function Notice({
  inline = false,
  beside = false,
  tone = 'danger',
  title,
  children,
  action,
  testID,
}: React.PropsWithChildren<{
  inline?: boolean;
  /** Keep a short repair next to its cause, e.g. Retry after reading a file size. */
  beside?: boolean;
  tone?: NoticeTone;
  title: string;
  action?: { label: string; icon?: PortalIcon; onPress: () => void };
  testID?: string;
}>) {
  const c = useDesign();
  const color = tone === 'danger' ? c.danger : tone === 'warning' ? c.warning : undefined;
  return (
    <View
      testID={testID}
      accessibilityRole={tone === 'info' ? undefined : 'alert'}
      accessibilityLiveRegion={tone === 'info' ? 'polite' : 'assertive'}
      style={{
        backgroundColor: inline ? undefined : c.card,
        borderRadius: t.radius.panel,
        paddingHorizontal: inline ? 0 : t.layout.rowX,
        paddingVertical: inline ? 0 : t.layout.rowY,
        gap: t.layout.related,
      }}
    >
      <Row style={{ gap: t.layout.related, alignItems: beside ? 'center' : 'flex-start' }}>
        {/* Centred on the cause's first line, however far the explanation wraps. */}
        <View style={{ height: t.leading.label, justifyContent: 'center' }}>
          <StateIcon icon={TONE_ICON[tone]} size={t.icon.control} color={color ?? c.secondary} />
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
          <Copy size="label" style={{ fontWeight: '500', ...(color ? { color } : {}) }}>
            {title}
          </Copy>
          {!!children && (
            <Copy size="metadata" style={{ color: c.secondary }}>
              {children}
            </Copy>
          )}
        </View>
        {beside && action && (
          <Action kind="text" onPress={action.onPress}>
            {action.label}
          </Action>
        )}
      </Row>
      {!beside && action && (
        <Row>
          <Action kind="secondary" small icon={action.icon} onPress={action.onPress}>
            {action.label}
          </Action>
        </Row>
      )}
    </View>
  );
}
