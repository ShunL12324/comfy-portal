import Constants from 'expo-constants';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import Settings from '@/app/settings';
import About from '@/app/settings/about';
import { ConnectionsSheet } from '@/features/server/components/connections-sheet';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { SettingsRow } from '@/features/ai-assistant/components/settings-row';

const mockPush = jest.fn(),
  mockDismiss = jest.fn(),
  mockExternal = jest.fn(),
  mockSet = jest.fn();
let mockTheme = 'light',
  mockRejected = false;
jest.mock('expo-constants', () => ({ __esModule: true, default: {} }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, dismissTo: mockDismiss }) }));
jest.mock('expo-linking', () => ({ openURL: async (url: string) => mockExternal(url) }));
jest.mock('@/store/theme', () => ({
  useThemeStore: (select: (s: unknown) => unknown) => select({ preference: mockTheme, setPreference: mockSet }),
}));
jest.mock('@/features/server/components/connections-sheet', () => ({ ConnectionsSheet: 'Connections' }));
jest.mock('@/features/server/stores/server-store', () => ({ useServersStore: () => [] }));
jest.mock('@/features/keys/stores/key-index-store', () => ({
  useRejectedServiceKeyCount: () => (mockRejected ? 2 : 0),
}));
jest.mock('@/features/ai-assistant/stores/ai-assistant-store', () => ({ useAIKeyRejected: () => mockRejected }));
jest.mock('@/components/layout/app-bar', () => ({ AppBar: 'AppBar' }));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: 'Page',
  useFloatingBar: () => ({ insets: { top: 16, bottom: 34 } }),
}));
jest.mock('@/constants/icons', () => new Proxy({}, { get: (_, key) => String(key) }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ContentGroup: 'Group' }));
jest.mock('@/components/ui/design-system/page-scroll-view', () => ({ PageScrollView: 'Scroll' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Button' }));
jest.mock('@/hooks/use-floating-insets', () => ({ indicatorInsets: () => ({}) }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
let tree: ReactTestRenderer;
const labels = () =>
  tree.root.findAllByType(SettingsRow).map((row) => row.findByType(PressSurface).props.accessibilityLabel);
const press = (id: string) =>
  act(() => {
    tree.root.findByProps({ testID: id }).props.onPress();
  });
beforeEach(() => {
  jest.clearAllMocks();
  mockTheme = 'light';
  mockRejected = false;
  act(() => {
    tree = create(<Settings />);
  });
});
afterEach(() => {
  act(() => tree.unmount());
  Object.assign(Constants, { expoConfig: null, platform: null });
});

test('the eight rows use the existing screens, one appearance choice and just the relevant warnings', () => {
  expect(labels()).toEqual([
    'Connections',
    'Environments',
    'Workflow history',
    'AI assistant',
    'Keys & tokens',
    'Appearance, Light',
    'Connection guide',
    'About Comfy Portal',
  ]);
  for (const row of tree.root.findAllByType(SettingsRow).slice(1)) act(() => row.props.onPress());
  expect(mockPush.mock.calls.flat()).toEqual([
    '/explore',
    '/settings/history-workflows',
    '/settings/ai-assistant',
    '/settings/keys',
    '/settings/guide',
    '/settings/about',
  ]);
  const before = tree.root.findByProps({ testID: 'settings-theme' }).findByType('Appearance' as never);
  expect(tree.root.findAllByType('Appearance' as never)).toHaveLength(1);
  for (const [mode, glyph] of [
    ['light', 'Sun'],
    ['dark', 'Moon'],
    ['system', 'SunMoon'],
  ]) {
    const choice = tree.root.findByProps({ testID: 'appearance-' + mode });
    expect(choice.findByType(glyph as never).props.mode).toBeUndefined();
  }
  press('appearance-dark');
  expect(mockSet).toHaveBeenCalledWith('dark');
  mockTheme = 'dark';
  mockRejected = true;
  act(() => tree.update(<Settings />));
  expect(tree.root.findByProps({ testID: 'settings-theme' }).findByType('Appearance' as never)).toBe(before);
  expect(labels().slice(3, 6)).toEqual(['AI assistant, Key rejected', 'Keys & tokens, 2 rejected', 'Appearance, Dark']);
});
test('closing the connection sheet stays on Settings and committing a choice returns to Studio only after dismissal', () => {
  const sheet = () => tree.root.findByType(ConnectionsSheet).props;
  press('settings-connections');
  expect(sheet().open).toBe(true);
  act(() => sheet().onClose());
  expect(sheet().open).toBe(false);
  expect(mockDismiss).not.toHaveBeenCalled();
  press('settings-connections');
  act(() => sheet().onClose());
  act(() => sheet().onSelected('s2'));
  expect(mockDismiss).toHaveBeenCalledWith('/');
  expect(mockPush).not.toHaveBeenCalled();
});
test('About retains the legal documents and opens only the requested external link', () => {
  act(() => tree.update(<About />));
  expect(labels()).toEqual(['Privacy policy', 'Terms of service', 'Rate Comfy Portal', 'Source code']);
  expect(mockExternal).not.toHaveBeenCalled();
  for (const row of tree.root.findAllByType(SettingsRow))
    act(() => {
      row.props.onPress();
    });
  expect(mockPush.mock.calls.flat()).toEqual(['/settings/legal/privacy', '/settings/legal/terms']);
  expect(mockExternal.mock.calls.flat()).toEqual([
    'https://apps.apple.com/us/app/comfy-portal/id6741044736',
    'https://github.com/ShunL12324/comfy-portal',
  ]);
});

test.each([
  [{ version: '1.1.0', ios: { buildNumber: '999' } }, { ios: { buildNumber: '1' } }, 'Version 1.1.0 (Build 1)'],
  [{ version: '1.1.0' }, { android: { versionCode: 902 } }, 'Version 1.1.0 (Build 902)'],
  [{ version: '1.1.0', ios: { buildNumber: '999' } }, { ios: { buildNumber: '  ' } }, 'Version 1.1.0'],
  [null, { ios: { buildNumber: '902' } }, 'Build 902'],
  [null, null, undefined],
] as const)(
  'About displays the project version and only a native build for %j and %j',
  (expoConfig, platform, expected) => {
    Object.assign(Constants, { expoConfig, platform });
    act(() => tree.update(<About />));
    expect(tree.root.findAllByProps({ testID: 'installed-release' })[0]?.props.children).toBe(expected);
    expect(labels()).toContain('Privacy policy');
  },
);
