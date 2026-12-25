import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useFonts } from 'expo-font';
import { hideAsync } from 'expo-splash-screen';
import { Stack } from 'expo-router';
import { captureException } from '@sentry/react-native';
import { useSharedImage } from '@/features/quick-action/hooks/use-shared-image';
import { useEnvironmentsHydrated } from '@/features/cloud/stores/environment-store';
import { seedBuiltInEnvironments } from '@/features/cloud/built-in';
import { LegacyRentalNotice } from '@/features/cloud/components/legacy-rental-notice';
import { AppToast } from '@/utils/toast';
import { useNodeDisplayStore, useNodeRead, startNodeSettings } from '@/features/workflow/stores/node-display-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import RootLayout from '@/app/_layout';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'fresh' }));
jest.mock('@/features/quick-action/components/incoming-file-sheet', () => ({ IncomingFileSheet: 'IncomingFileSheet' }));
jest.mock('../../global.css', () => ({}));
// The root tests exercise startup effects. The sidebar and motion subscription
// have their own suites and must not load native UI dependencies here.
jest.mock('@/features/workflow/components/print-relay', () => ({
  PrintRelay: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@/components/layout/studio-frame', () => ({ StudioFrame: jest.fn() }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => false }));
jest.mock('@/features/workflow/components/workspace-state', () => ({
  WorkspaceState: ({ children }: any) => children ?? null,
}));
jest.mock('@/components/ui/design-system/primitives', () => ({ DesignScope: 'DesignScope', Action: 'Action' }));
jest.mock('@/components/ui/gluestack-ui-provider', () => ({ GluestackUIProvider: 'GluestackUIProvider' }));
jest.mock('@/constants/font-assets', () => ({ fontAssets: {} }));
jest.mock('@/features/ai-assistant/model-catalog', () => ({ loadCachedCatalog: jest.fn() }));
jest.mock('@/features/cloud/components/legacy-rental-notice', () => ({ LegacyRentalNotice: 'LegacyRentalNotice' }));
jest.mock('@/features/cloud/built-in', () => ({ seedBuiltInEnvironments: jest.fn() }));
jest.mock('@/features/cloud/stores/environment-store', () => ({ useEnvironmentsHydrated: jest.fn() }));
jest.mock('@/features/generation/services/job-recovery', () => ({ reconcileAll: jest.fn(), watchAppState: jest.fn() }));
jest.mock('@/features/quick-action/hooks/use-shared-image', () => ({ useSharedImage: jest.fn() }));
jest.mock('@/services/storage-migration', () => ({ runStorageMigrations: jest.fn() }));
jest.mock('@/services/secrets/known-secrets', () => ({ scrubWithKnownSecrets: jest.fn() }));
jest.mock('@/services/secrets/startup', () => ({ startSecrets: jest.fn() }));
jest.mock('@/shims/ai-sdk-streams', () => ({}));
jest.mock('@/shims/crypto-random-uuid', () => ({}));
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => 'light', useThemeStore: () => 'light' }));
jest.mock('@/utils/toast', () => ({ AppToast: 'AppToast' }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: 'BottomSheetModalProvider' }));
jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  mobileReplayIntegration: jest.fn(),
  captureException: jest.fn(),
  wrap: (app: unknown) => app,
}));
jest.mock('expo-font', () => ({ useFonts: jest.fn() }));
jest.mock('expo-router', () => ({
  Stack: Object.assign(({ children }: React.PropsWithChildren) => children, { Screen: 'Screen' }),
}));
jest.mock('expo-router/react-navigation', () => ({ ThemeProvider: 'ThemeProvider', DarkTheme: {}, DefaultTheme: {} }));
jest.mock('expo-splash-screen', () => ({ preventAutoHideAsync: jest.fn(), hideAsync: jest.fn() }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'GestureHandlerRootView' }));
jest.mock('react-native-keyboard-controller', () => ({ KeyboardProvider: 'KeyboardProvider' }));
jest.mock('react-native-reanimated', () => ({ configureReanimatedLogger: jest.fn(), ReanimatedLogLevel: {} }));

beforeEach(() => {
  jest.clearAllMocks();
  useNodeRead.setState('ready');
  jest.mocked(useEnvironmentsHydrated).mockReturnValue(false);
});

it.each([null, new Error('Font unavailable')])(
  'allows shares exactly when the navigation tree mounts (font error %p)',
  (error) => {
    jest.mocked(useFonts).mockReturnValue([false, null]);
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(<RootLayout />);
    });
    expect(tree.toJSON()).toBeNull();
    expect(useSharedImage).toHaveBeenCalledTimes(1);
    expect(useSharedImage).toHaveBeenLastCalledWith(false);
    expect(hideAsync).not.toHaveBeenCalled();

    jest.mocked(useFonts).mockReturnValue([!error, error]);
    act(() => tree.update(<RootLayout />));
    expect(tree.root.findAllByType(Stack)).toHaveLength(1);
    expect(tree.root.findByType(AppToast).props.root).toBe(true);
    expect(tree.root.findAllByType(LegacyRentalNotice)).toHaveLength(1);
    expect(useSharedImage).toHaveBeenCalledTimes(2);
    expect(useSharedImage).toHaveBeenLastCalledWith(true);
    expect(hideAsync).toHaveBeenCalledTimes(1);
    if (error) expect(captureException).toHaveBeenCalledWith(error);
    else expect(captureException).not.toHaveBeenCalled();
    act(() => tree.unmount());
  },
);

it('waits for a readable environment library before seeding and retries only after a fresh successful read', () => {
  jest.mocked(useFonts).mockReturnValue([true, null]);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<RootLayout />);
  });
  const render = (ready: boolean) => {
    jest.mocked(useEnvironmentsHydrated).mockReturnValue(ready);
    act(() => tree.update(<RootLayout />));
  };
  render(false);
  expect(seedBuiltInEnvironments).not.toHaveBeenCalled();
  render(true);
  render(true);
  expect(seedBuiltInEnvironments).toHaveBeenCalledTimes(1);
  render(false);
  expect(seedBuiltInEnvironments).toHaveBeenCalledTimes(1);
  render(true);
  expect(seedBuiltInEnvironments).toHaveBeenCalledTimes(2);
  act(() => tree.unmount());
});

const key = 'workflow-node-display';
const writes = () => jest.mocked(AsyncStorage.setItem).mock.calls.filter(([name]) => name === key);
const graph = {
  '5': { id: '5', class_type: 'KSampler', inputs: { seed: 7 } },
  '7': { id: '7', class_type: 'SaveImage', inputs: { filename_prefix: 'image' } },
  '9:8': { id: '9:8', class_type: 'RandomNoise', inputs: { noise_seed: 0 } },
};
async function coldStart() {
  useNodeRead.setState('reading');
  useNodeDisplayStore.setState({ displays: {} });
  await useWorkflowStore.persist.rehydrate();
  jest.mocked(AsyncStorage.setItem).mockClear();
  jest.mocked(useFonts).mockReturnValue([false, null]);
}

it('upgrades every binding at root startup, before fonts, navigation, server access or any editor, only once', async () => {
  await AsyncStorage.clear();
  await AsyncStorage.setItem(
    'cp-workflows-v2',
    JSON.stringify({
      version: 0,
      state: {
        assets: [{ id: 'a', data: graph }],
        bindings: ['active', 'not-opened', 'untouched'].map((id) => ({ id, assetId: 'a', serverId: 's' })),
      },
    }),
  );
  await AsyncStorage.setItem(
    key,
    JSON.stringify({
      version: 0,
      state: {
        displays: {
          active: { pinnedIds: ['9:8', '7', '5'], hidden: { '9': true, '7': false }, bypassed: ['9'] },
          'not-opened': { pinnedIds: [], hidden: {}, bypassed: ['5'] },
        },
      },
    }),
  );
  const expected = {
    version: 1,
    state: {
      displays: {
        active: { pinnedIds: ['7', '5'], bypassed: ['9'] },
        'not-opened': { pinnedIds: [], bypassed: ['5'] },
        untouched: { pinnedIds: ['5', '9:8'], bypassed: [] },
      },
    },
  };
  for (const count of [1, 0]) {
    await coldStart();
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(<RootLayout />);
    });
    expect(tree.toJSON()).toBeNull();
    expect(useSharedImage).toHaveBeenLastCalledWith(false);
    expect(useNodeRead.getState()).toBe('ready');
    expect(writes()).toHaveLength(count);
    expect(JSON.parse((await AsyncStorage.getItem(key))!)).toEqual(expected);
    expect(useNodeDisplayStore.getState().displays).toEqual(expected.state.displays);
    act(() => tree.unmount());
  }
});

it('keeps navigation and incoming shares closed until a retry has actually committed', async () => {
  await AsyncStorage.clear();
  const old = JSON.stringify({
    version: 0,
    state: { displays: { stale: { pinnedIds: ['5'], hidden: {}, bypassed: ['3'] } } },
  });
  await AsyncStorage.setItem(key, old);
  await coldStart();
  jest.mocked(useFonts).mockReturnValue([true, null]);
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk full'));
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<RootLayout />);
  });
  expect(useNodeRead.getState()).toBe('failed');
  expect(await AsyncStorage.getItem(key)).toBe(old);
  expect(useNodeDisplayStore.getState().displays).toEqual({});
  expect(tree.root.findAllByType(Stack)).toHaveLength(0);
  expect(useSharedImage).toHaveBeenLastCalledWith(false);
  const retryButton = () => tree.root.findByProps({ testID: 'startup-retry-node-settings' });
  const retry = retryButton().props.onPress;
  let finish!: () => void;
  const writing = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const write = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(async (...args) => {
    await writing;
    await write(...args);
  });
  await act(async () => {
    retry();
    retry();
  });
  expect(retryButton().props.disabled).toBe(true);
  expect(hideAsync).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType(Stack)).toHaveLength(0);
  expect(await AsyncStorage.getItem(key)).toBe(old);
  await act(async () => {
    finish();
    await startNodeSettings();
  });
  expect(hideAsync).toHaveBeenCalledTimes(1);
  expect(writes()).toHaveLength(2);
  expect(tree.root.findAllByType(Stack)).toHaveLength(1);
  expect(useSharedImage).toHaveBeenLastCalledWith(true);
  expect(useNodeDisplayStore.getState().displays.stale).toEqual({ pinnedIds: ['5'], bypassed: ['3'] });
  act(() => tree.unmount());
});
