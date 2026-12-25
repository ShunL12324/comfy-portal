import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Box, GalleryStack, Server, Settings, Workflow, type PortalIcon } from '@/constants/icons';
import { useRouter } from 'expo-router';
import { ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export const destinations = [
  { name: 'index', href: '/', label: 'Workflows', icon: Workflow },
  { name: 'gallery', href: '/gallery', label: 'Gallery', icon: GalleryStack },
  { name: 'servers', href: '/servers', label: 'Connections', icon: Server },
  { name: 'explore', href: '/explore', label: 'Environments', icon: Box },
  { name: 'settings', href: '/settings', label: 'Settings', icon: Settings },
] as const satisfies readonly { name: string; href: string; label: string; icon: PortalIcon }[];

/** Tablets keep nearby destinations visible. Workflows stays selected on a run and returns to the library when tapped. */
export function StudioSidebar({ page }: { page: string }) {
  const c = useDesign();
  const safe = useSafeAreaInsets();
  const router = useRouter();
  return (
    <ScrollView
      testID="studio-sidebar"
      scrollsToTop={false}
      contentInsetAdjustmentBehavior="never"
      style={{
        width: t.sidebar.width + safe.left,
        height: '100%',
        flexGrow: 0,
        backgroundColor: c.well,
      }}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: safe.top + t.sidebar.titleTop,
        paddingBottom: safe.bottom + t.layout.field,
        paddingLeft: safe.left + t.sidebar.side,
        paddingRight: t.sidebar.side,
        gap: t.layout.label,
      }}
    >
      <Copy
        accessibilityRole="header"
        size="title"
        style={{ ...t.sidebar.title, marginHorizontal: t.layout.field, marginBottom: t.sidebar.titleEnd }}
      >
        Comfy Portal
      </Copy>
      {destinations.map(({ name, href, label, icon: Icon }) => {
        const selected = page === name || (page === 'run' && name === 'index');
        return (
          <PressSurface
            key={name}
            testID={`studio-tab-${name}`}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            outerStyle={name === 'settings' ? { marginTop: 'auto' } : undefined}
            feedback="wash"
            radius={t.radius.control}
            onPress={() => {
              if (page !== name) router.navigate(href);
            }}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              minHeight: t.height.search,
              gap: t.layout.field,
              paddingHorizontal: t.sidebar.side,
              paddingVertical: t.layout.rowY,
              borderRadius: t.radius.control,
              backgroundColor: selected ? c.card : 'transparent',
            }}
          >
            <Icon
              size={t.sidebar.icon}
              strokeWidth={iconStroke(t.sidebar.icon)}
              color={selected ? c.ink : c.secondary}
              active={selected}
            />
            <Copy
              size="body"
              style={{
                flexShrink: 1,
                ...t.sidebar.item,
                fontFamily: selected ? t.font.semibold : t.font.medium,
                color: selected ? c.ink : c.secondary,
              }}
            >
              {label}
            </Copy>
          </PressSurface>
        );
      })}
    </ScrollView>
  );
}
