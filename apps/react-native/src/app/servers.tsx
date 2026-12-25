import { View } from 'react-native';
import { type AddServerModalRef } from '@/features/server/components/add-server-modal';
import { Action } from '@/components/ui/design-system/primitives';
import { Notice } from '@/components/ui/design-system/notice';
import { usePageGutter } from '@/hooks/use-device-layout';
import { RefreshCw, Plus } from '@/constants/icons';
import { useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { RefreshScrollView } from '@/components/ui/design-system/pull-refresh';
import { designTokens as t } from '@/constants/design-tokens';
import { ConnectionList, selectConnection } from '@/features/server/components/connections-sheet';
import { useServerObservations } from '@/features/server/hooks/use-server-observations';
import { useServersStore } from '@/features/server/stores/server-store';
import { LibraryGate } from '@/features/workflow/components/library-gate';
import { indicatorInsets } from '@/hooks/use-floating-insets';
import { showToast } from '@/utils/toast';

/** The same connection picker is a full page for direct links and the tablet sidebar. */
export default function ConnectionsScreen() {
  const frame = useFloatingBar();
  const gutter = usePageGutter();
  const add = useRef<AddServerModalRef>(null);
  const [offline, setOffline] = useState(0);
  useServerObservations();
  const router = useRouter();
  const locked = useRef(false);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (locked.current) return;
    locked.current = true;
    setRefreshing(true);
    setOffline(0);
    try {
      const { servers, refreshServer } = useServersStore.getState();
      const checks = await Promise.allSettled(servers.map((s) => refreshServer(s.id)));
      const current = useServersStore.getState().servers;
      const failures = current.filter((s) => s.status === 'offline').length;
      setOffline(failures);
      if (!failures && !checks.some((r) => r.status === 'rejected')) showToast.success('Connections refreshed');
      else if (!failures) showToast.error('Couldn’t refresh all connections');
    } finally {
      locked.current = false;
      setRefreshing(false);
    }
  };
  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <AppBar
          title="Connections"
          showBack
          rightElement={
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Action
                kind="text"
                icon={RefreshCw}
                loading={refreshing}
                loadingAnimation="rotate-icon"
                label="Refresh connections"
                testID="servers-refresh"
                onPress={refresh}
              />
              <Action
                kind="text"
                icon={Plus}
                label="Add connection"
                testID="servers-add"
                onPress={() => add.current?.present()}
              />
            </View>
          }
        />
      }
    >
      <LibraryGate>
        <RefreshScrollView
          topInset={frame.insets.top}
          {...indicatorInsets(frame.insets)}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshing={refreshing}
          onRefresh={refresh}
          contentContainerStyle={{
            gap: t.layout.inset,
            paddingTop: frame.insets.top,
            paddingHorizontal: gutter,
            paddingBottom: frame.insets.bottom + t.layout.inset,
          }}
        >
          {!!offline && (
            <Notice title={offline === 1 ? 'One connection is offline.' : offline + ' connections are offline.'} />
          )}
          <ConnectionList
            add={add}
            onChoose={(server) => selectConnection(server, () => router.navigate('/'))}
            onAsk={(server) => router.push({ pathname: '/agent', params: { serverId: server.id } })}
          />
        </RefreshScrollView>
      </LibraryGate>
    </FloatingBarPage>
  );
}
