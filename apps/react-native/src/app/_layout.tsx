import { StudioFrame } from '@/components/layout/studio-frame';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { WorkspaceState } from '@/features/workflow/components/workspace-state';
import { Action, DesignScope } from '@/components/ui/design-system/primitives';
import { GluestackUIProvider } from '@/components/ui/gluestack-ui-provider';
import { designColors } from '@/constants/design-tokens';
import { loadCachedCatalog } from '@/features/ai-assistant/model-catalog';
import { LegacyRentalNotice } from '@/features/cloud/components/legacy-rental-notice';
import { seedBuiltInEnvironments } from '@/features/cloud/built-in';
import { useEnvironmentsHydrated } from '@/features/cloud/stores/environment-store';
import { reconcileAll, watchAppState } from '@/features/generation/services/job-recovery';
import { IncomingFileSheet } from '@/features/quick-action/components/incoming-file-sheet';
import { useSharedImage } from '@/features/quick-action/hooks/use-shared-image';
import { PrintRelay } from '@/features/workflow/components/print-relay';
import { startNodeSettings, useNodeRead } from '@/features/workflow/stores/node-display-store';
import { runStorageMigrations } from '@/services/storage-migration';
import { scrubWithKnownSecrets } from '@/services/secrets/known-secrets';
import { startSecrets } from '@/services/secrets/startup';
import '../../global.css';
import '@/shims/ai-sdk-streams';
import '@/shims/crypto-random-uuid';
import { useResolvedTheme, useThemeStore } from '@/store/theme';
import { AppToast } from '@/utils/toast';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import * as Sentry from '@sentry/react-native';
import { useFonts } from 'expo-font';
import { fontAssets } from '@/constants/font-assets';
import { Stack } from 'expo-router';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { configureReanimatedLogger, ReanimatedLogLevel } from 'react-native-reanimated';

Sentry.init({
  dsn: 'https://98d5701ad9a66997c72863211e66306a@o4509226334683136.ingest.us.sentry.io/4510933704048640',
  sendDefaultPii: false,
  // Console lines become Sentry logs in release builds. A development build's console (every diagnostics line)
  // stays in Metro, so it isn't scrubbed and queued for nothing.
  enableLogs: !__DEV__,

  // Nothing reaches Sentry with a key in it: token= parameters, Authorization values and every stored secret go.
  beforeSend: (event) => scrubWithKnownSecrets(event),
  beforeSendTransaction: (event) => scrubWithKnownSecrets(event),
  beforeBreadcrumb: (breadcrumb) => scrubWithKnownSecrets(breadcrumb),
  beforeSendLog: (log) => scrubWithKnownSecrets(log),

  // Session Replay — record 10% of sessions, 100% on error. Masking is pinned, not left to the SDK's defaults.
  replaysSessionSampleRate: 0.1,
  replaysOnErrorSampleRate: 1,
  integrations: [Sentry.mobileReplayIntegration({ maskAllText: true, maskAllImages: true, maskAllVectors: true })],
});

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

// disable reanimated logger
configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false, // Reanimated runs in strict mode by default
});

const CustomDarkTheme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: designColors.dark.paper,
    card: designColors.dark.paper,
  },
};

const CustomLightTheme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    background: designColors.light.paper,
    card: designColors.light.paper,
  },
};

function RootLayoutNav() {
  // Static Inter faces, Plex for italics, code and IDs.
  const [loaded, fontError] = useFonts(fontAssets);

  const preference = useThemeStore((s) => s.preference);
  const colorScheme = useResolvedTheme();
  const reduced = useMotionReduced();
  // Font errors fall back to system text. The navigator and incoming share become ready together.
  const nodeRead = useNodeRead();
  // Keep the retry screen in place after the native splash has been dismissed.
  const [retrying, setRetrying] = useState(false);
  const startupReady = loaded || !!fontError;
  const delivery = useSharedImage(startupReady && nodeRead === 'ready');

  // Examples join the user's own environments once the stored list is known,
  // so a deleted example is never added back.
  const environmentsHydrated = useEnvironmentsHydrated();
  useEffect(() => {
    if (environmentsHydrated) seedBuiltInEnvironments();
  }, [environmentsHydrated]);

  useEffect(() => {
    if (fontError) Sentry.captureException(fontError);
    if (startupReady) void SplashScreen.hideAsync();
  }, [startupReady, fontError]);

  // Generations outlive the run screen, and the server buffers nothing for a
  // disconnected client. Coming back to the foreground is the moment to ask
  // what finished while we were away and pull those results down.
  useEffect(() => {
    // Only the local settings read must finish before the editor or an incoming share can open.
    void startNodeSettings();
    // Started here rather than waited on: the gallery renders from the store
    // and fills in as assets are indexed. `reconcileAll` awaits the same pass
    // internally, so ordering does not depend on this line.
    void runStorageMigrations();
    // Keys move into the vault (once) and are read into memory before anything that uses them runs.
    void startSecrets();
    // The AI model lists last refreshed in Settings (the bundled copy until then).
    void loadCachedCatalog();
    void reconcileAll();

    return watchAppState();
  }, []);

  if (!startupReady) return null;

  return (
    <>
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: designColors[colorScheme].paper }}>
        <KeyboardProvider>
          <GluestackUIProvider mode={preference}>
            <DesignScope mode={colorScheme === 'dark' ? 'dark' : 'light'}>
              <ThemeProvider value={colorScheme === 'dark' ? CustomDarkTheme : CustomLightTheme}>
                {nodeRead !== 'ready' ? (
                  nodeRead === 'reading' && !retrying ? (
                    <WorkspaceState />
                  ) : (
                    <WorkspaceState title="Couldn’t finish updating node settings">
                      <Action
                        testID="startup-retry-node-settings"
                        kind="primary"
                        disabled={retrying}
                        loading={retrying}
                        onPress={() => {
                          setRetrying(true);
                          void startNodeSettings().finally(() => setRetrying(false));
                        }}
                      >
                        Retry
                      </Action>
                    </WorkspaceState>
                  )
                ) : (
                  <BottomSheetModalProvider>
                    <PrintRelay>
                      <Stack
                        screenLayout={StudioFrame}
                        screenOptions={{
                          headerShown: false,
                          animation: reduced ? 'none' : 'default',
                          contentStyle: { backgroundColor: designColors[colorScheme].paper },
                        }}
                      >
                        <Stack.Screen name="index" />
                        <Stack.Screen name="workflow/[serverId]" options={{ animation: 'none' }} />
                        <Stack.Screen name="settings" options={{ animation: reduced ? 'none' : 'slide_from_bottom' }} />
                      </Stack>
                    </PrintRelay>
                    {delivery && <IncomingFileSheet key={delivery.file.id} {...delivery} />}
                    <LegacyRentalNotice />
                  </BottomSheetModalProvider>
                )}

                <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} animated={false} />
              </ThemeProvider>
            </DesignScope>
          </GluestackUIProvider>
        </KeyboardProvider>
      </GestureHandlerRootView>
      <AppToast root />
    </>
  );
}

export default Sentry.wrap(RootLayoutNav);
