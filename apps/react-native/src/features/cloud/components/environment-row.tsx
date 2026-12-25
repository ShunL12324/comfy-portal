import { StyleSheet, View } from 'react-native';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { BookmarkFilled, ChevronRight, type PortalIcon } from '@/constants/icons';

/** Flat data keeps the whole collection virtualized, including the biggest section. */
export function grouped<T>(heading: string, items: T[]) {
  return items.map((item, index) => ({
    item,
    heading: index === 0 ? heading : undefined,
    last: index === items.length - 1,
  }));
}

/** Names can differ only at the end, including on narrow screens and at large text sizes. */
export function EnvironmentRow({
  heading,
  library = false,
  favorite = false,
  last,
  name,
  icon,
  onPress,
  onLongPress,
  label,
  testID,
}: {
  heading?: string;
  library?: boolean;
  favorite?: boolean;
  last: boolean;
  name: string;
  icon: PortalIcon;
  label: string;
  onPress: () => void;
  onLongPress?: () => void;
  testID?: string;
}) {
  const c = useDesign();
  return (
    <View>
      {heading ? (
        <Copy
          accessibilityRole="header"
          size="metadata"
          style={{ color: c.secondary, marginBottom: t.layout.related, fontFamily: t.font.medium }}
        >
          {heading}
        </Copy>
      ) : null}
      <View
        style={{
          backgroundColor: c.card,
          overflow: 'hidden',
          borderTopLeftRadius: heading ? t.radius.panel : 0,
          borderTopRightRadius: heading ? t.radius.panel : 0,
          borderBottomLeftRadius: last ? t.radius.panel : 0,
          borderBottomRightRadius: last ? t.radius.panel : 0,
          marginBottom: last ? t.layout.section : 0,
        }}
      >
        <PressSurface
          feedback="wash"
          radius={t.radius.control}
          testID={testID}
          outerStyle={{ marginVertical: t.layout.related / 2 }}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityActions={onLongPress ? [{ name: 'longpress', label: 'Environment options' }] : undefined}
          onAccessibilityAction={
            onLongPress
              ? ({ nativeEvent }) => {
                  if (nativeEvent.actionName === 'longpress') onLongPress();
                }
              : undefined
          }
          onPress={onPress}
          onLongPress={onLongPress}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: library ? t.height.action : t.height.touch + t.layout.label,
            paddingHorizontal: t.layout.inset,
            paddingVertical: library ? t.layout.field : t.layout.label,
            gap: (t.layout.inset + t.layout.field) / 2,
          }}
        >
          <StateIcon icon={icon} size={t.icon.large} color={c.secondary} />
          <Copy
            textBreakStrategy="balanced"
            lineBreakStrategyIOS="standard"
            style={{ flex: 1, minWidth: 0, fontFamily: t.font.medium }}
          >
            {name}
          </Copy>
          {favorite && <StateIcon icon={BookmarkFilled} size={t.icon.control} color={c.ink} />}
          <StateIcon icon={ChevronRight} size={t.icon.small} color={c.muted} />
        </PressSurface>
        {!last && (
          <View
            style={{
              height: StyleSheet.hairlineWidth,
              backgroundColor: c.line,
              marginLeft: t.layout.inset + t.icon.large + (t.layout.inset + t.layout.field) / 2,
              marginRight: t.layout.inset,
            }}
          />
        )}
      </View>
    </View>
  );
}
