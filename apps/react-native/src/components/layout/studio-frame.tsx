import { StudioSidebar, destinations } from './studio-sidebar';
import { floatingSurfaces } from '@/components/ui/design-system/glass';
import { useDesign } from '@/components/ui/design-system/primitives';
import { AgentLiveBar } from '@/features/ai-assistant/components/agent-live-bar';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { useDeviceLayout } from '@/hooks/use-device-layout';
import { FloatingInsetsProvider } from '@/hooks/use-floating-insets';
import { useRouter } from 'expo-router';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

function LibraryPage({ page, children }: { page: string; children: ReactNode }) {
  const c = useDesign();
  const router = useRouter();
  const { isTabletWidth } = useDeviceLayout();
  const safe = useSafeAreaInsets();
  const running = useAgentActivityStore((s) => Object.values(s.runs).some((run) => !run.scope));
  const [height, setHeight] = useState(0);
  const measure = useCallback((event: LayoutChangeEvent) => setHeight(event.nativeEvent.layout.height), []);
  const open = useCallback(
    (conversationId: string) => {
      router.push({ pathname: '/agent', params: { conversationId } });
    },
    [router],
  );
  // A flat live bar takes real space, including the home indicator. A floating
  // one reports its entire footprint for pages with a sticky footer.
  const bottom = floatingSurfaces && running ? height : 0;
  const floats = useMemo(() => ({ top: 0, bottom }), [bottom]);
  const pane = useMemo(() => (isTabletWidth ? { ...safe, left: 0 } : safe), [safe, isTabletWidth]);
  const content = useMemo(() => (running && !floatingSurfaces ? { ...pane, bottom: 0 } : pane), [pane, running]);
  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: c.paper }}>
      {isTabletWidth && <StudioSidebar page={page} />}
      <View style={{ flex: 1, minWidth: 0 }}>
        <SafeAreaInsetsContext.Provider value={content}>
          <FloatingInsetsProvider value={floats}>{children}</FloatingInsetsProvider>
        </SafeAreaInsetsContext.Provider>
        {running && (
          <SafeAreaInsetsContext.Provider value={pane}>
            <AgentLiveBar floating={floatingSurfaces} onOpen={open} onLayout={floatingSurfaces ? measure : undefined} />
          </SafeAreaInsetsContext.Provider>
        )}
      </View>
    </View>
  );
}

/** Only the four library routes share the sidebar and agent activity indicator. */
export function StudioFrame({ route, children }: { route: { name: string }; children: ReactNode }) {
  return destinations.some(({ name }) => name !== 'settings' && name === route.name) ? (
    <LibraryPage page={route.name}>{children}</LibraryPage>
  ) : (
    <>{children}</>
  );
}
