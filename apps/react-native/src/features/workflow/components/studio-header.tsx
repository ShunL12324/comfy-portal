import { useRouter } from 'expo-router';
import { usePageGutter } from '@/hooks/use-device-layout';
import { View, useWindowDimensions } from 'react-native';
import { StudioMark } from './studio-mark';
import { Action, Copy, StatusDot, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronDown, ChevronLeft, GalleryStack, Settings } from '@/constants/icons';
import { serverStatus } from '@/features/server/utils/server-summary';
import type { Server } from '@/features/server/types';

export function StudioHeader({
  server,
  onSwitch,
  back,
  gallery = true,
}: {
  server?: Server;
  onSwitch?: () => void;
  back?: boolean;
  gallery?: boolean;
}) {
  const router = useRouter();
  const c = useDesign();
  const short = useWindowDimensions().height < t.navigation.shortWindow;
  const gutter = usePageGutter();
  const status = server && serverStatus(server.status, server.latency);
  return (
    <View
      style={{
        paddingTop: short ? 0 : t.navigation.topGap,
        paddingBottom: short ? 0 : t.layout.related,
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: gutter - t.layout.rowY,
        gap: t.layout.related,
      }}
    >
      {back && (
        <Action
          kind="text"
          testID="app-bar-back"
          icon={ChevronLeft}
          iconSize={t.icon.nav}
          label="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        />
      )}
      {server && status ? (
        <PressSurface
          testID="server-title-menu"
          accessibilityRole="button"
          accessibilityLabel={'Switch connection, ' + server.name}
          accessibilityHint={status.label + ', ' + server.host + ':' + server.port}
          feedback="wash"
          radius={t.radius.control}
          onPress={onSwitch}
          outerStyle={{ flexShrink: 1, minWidth: 0 }}
          style={{
            minHeight: t.height.touch,
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.related,
            paddingHorizontal: t.layout.rowY,
          }}
        >
          <StatusDot state={status.tone} />
          <Copy
            size="section"
            numberOfLines={1}
            ellipsizeMode="middle"
            style={{ fontFamily: t.font.medium, flexShrink: 1 }}
          >
            {server.name}
          </Copy>
          <ChevronDown
            style={{ flexShrink: 0 }}
            size={t.icon.small}
            strokeWidth={iconStroke(t.icon.small)}
            color={c.secondary}
          />
        </PressSurface>
      ) : (
        <View style={{ marginLeft: t.layout.rowY }}>
          <StudioMark />
        </View>
      )}
      <View style={{ flexDirection: 'row', marginLeft: 'auto', gap: t.layout.related }}>
        {gallery && (
          <Action
            testID="studio-gallery"
            kind="text"
            icon={GalleryStack}
            iconSize={t.icon.nav}
            label="Gallery"
            onPress={() => router.push('/gallery')}
          />
        )}
        <Action
          testID="studio-settings"
          kind="text"
          icon={Settings}
          iconSize={t.icon.nav}
          label="Settings"
          onPress={() => router.push('/settings')}
        />
      </View>
    </View>
  );
}
