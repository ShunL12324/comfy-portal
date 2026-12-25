import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { ReactNode } from 'react';
import * as Linking from 'expo-linking';
import { EnrichedMarkdownText } from 'react-native-enriched-markdown';
import { readArticle } from '@/services/article';
import { router } from 'expo-router';
import { TabView } from 'react-native-tab-view';
import GuideScreen from '@/app/settings/guide';
import PrivacyScreen from '@/app/settings/legal/privacy';
import TermsScreen from '@/app/settings/legal/terms';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { useResolvedTheme } from '@/store/theme';
import { showToast } from '@/utils/toast';
import { Action, Copy, Segments } from '@/components/ui/design-system/primitives';
import { BarIcon } from '@/components/ui/design-system/bar-actions';
import { connectionGuidePath, docsPageUrl } from '@/utils/docs-url';

jest.mock('expo-linking', () => ({ openURL: jest.fn() }));
jest.mock('react-native-enriched-markdown', () => ({ EnrichedMarkdownText: 'Markdown' }));
jest.mock('expo-router', () => ({ router: { push: jest.fn(), dismissTo: jest.fn() } }));
jest.mock('@/hooks/use-device-layout', () => ({ usePageGutter: () => 21 }));
jest.mock('@/services/article', () => ({ ...jest.requireActual('@/services/article'), readArticle: jest.fn() }));
const mockPresent = jest.fn();
const mockSelect = jest.fn();
jest.mock('@/features/server/components/add-server-modal', () => ({
  AddServerModal: ({ ref, onAdded }: any) => {
    jest.requireActual('react').useImperativeHandle(ref, () => ({ present: mockPresent }));
    return jest.requireActual('react').createElement('Added', { testID: 'added', onAdded });
  },
}));
jest.mock('@/features/workflow/stores/studio-store', () => ({
  useStudioStore: { getState: () => ({ select: mockSelect }) },
}));
jest.mock('react-native-tab-view', () => ({
  TabView: ({
    navigationState,
    renderScene,
  }: {
    navigationState: { index: number; routes: unknown[] };
    renderScene: (props: { route: unknown }) => ReactNode;
  }) => renderScene({ route: navigationState.routes[navigationState.index] }),
}));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: jest.fn() }));
jest.mock('@/store/theme', () => ({ useResolvedTheme: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/components/ui/rotating-spinner', () => ({ RotatingSpinner: 'Spinner' }));
jest.mock('@/components/layout/app-bar', () => ({
  AppBar: ({ rightElement, bottomElement }: { rightElement: ReactNode; bottomElement: ReactNode }) => (
    <>
      {rightElement}
      {bottomElement}
    </>
  ),
}));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: ({ bar, children }: { bar: ReactNode; children: ReactNode }) => (
    <>
      {bar}
      {children}
    </>
  ),
  useFloatingBar: () => ({ insets: { bottom: 34 } }),
}));
jest.mock('@/components/ui/design-system/bar-actions', () => ({ BarIcon: 'Open' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () =>
    jest.requireActual('@/constants/design-tokens').designColors[jest.requireMock('@/store/theme').useResolvedTheme()],
  Copy: 'Copy',
  Segments: 'Segments',
  Action: 'Action',
}));

let tree: ReactTestRenderer;
const text = () => tree.root.findByType(EnrichedMarkdownText);
const status = () => tree.root.findAllByType(Copy).map((node) => node.props.children);
const open = () => tree.root.findByType(BarIcon).props.onPress();

beforeEach(() => {
  jest.useFakeTimers();
  jest
    .mocked(readArticle)
    .mockReset()
    .mockImplementation(async (topic, lang) => topic + ' ' + lang);
  jest
    .spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions')
    .mockReturnValue({ locale: 'en' } as Intl.ResolvedDateTimeFormatOptions);
  jest.mocked(useMotionReduced).mockReturnValue(false);
  jest.mocked(useResolvedTheme).mockReturnValue('light');
  jest.mocked(Linking.openURL).mockResolvedValue(true);
});

afterEach(() => {
  act(() => tree?.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test('shows a slow read after four seconds and can retry the bundled article', async () => {
  let reject!: (e: Error) => void;
  jest.mocked(readArticle).mockImplementationOnce(
    () =>
      new Promise((_, no) => {
        reject = no;
      }),
  );
  act(() => {
    tree = create(<TermsScreen />);
  });
  act(() => jest.advanceTimersByTime(3999));
  expect(status()).toEqual(['Loading…']);
  act(() => jest.advanceTimersByTime(1));
  expect(status()).toContain('Taking longer than usual…');
  open();
  expect(Linking.openURL).toHaveBeenCalledWith(docsPageUrl('terms'));
  await act(async () => {
    reject(new Error('Unavailable'));
  });
  expect(status()).toContain('Couldn’t load this page');
  await act(async () => {
    tree.root.findByType(Action).props.onPress();
  });
  expect(text().props.markdown).toBe('terms en');
  expect(text().props.selectable).toBe(true);
  expect(readArticle).toHaveBeenCalledTimes(2);
});

test('theme and browser failure preserve native text and scrolling. Language changes the current document and URL', async () => {
  await act(async () => {
    tree = create(<PrivacyScreen />);
  });
  const page = text();
  const ink = page.props.markdownStyle.paragraph.color;
  jest.mocked(useResolvedTheme).mockReturnValue('dark');
  act(() => tree.update(<PrivacyScreen />));
  expect(text()).toBe(page);
  expect(text().props.markdownStyle.paragraph.color).not.toBe(ink);
  expect(readArticle).toHaveBeenCalledTimes(1);
  jest.mocked(Linking.openURL).mockRejectedValueOnce(new Error('failed'));
  await act(async () => open());
  expect(Linking.openURL).toHaveBeenCalledWith(docsPageUrl('privacy'));
  expect(showToast.error).toHaveBeenCalledTimes(1);
  expect(text().props.markdown).toBe('privacy en');
  await act(async () => {
    tree.root.findByProps({ testID: 'article-language' }).props.onPress();
  });
  expect(text().props.markdown).toBe('privacy zh');
  open();
  expect(Linking.openURL).toHaveBeenLastCalledWith(docsPageUrl('zh/privacy'));
  text().props.onLinkPress({ url: '/zh/' });
  expect(Linking.openURL).toHaveBeenLastCalledWith(docsPageUrl('zh/'));
});

test('guide tap, swipe and language always open the active article including the correct RunPod section', async () => {
  let stale!: (s: string) => void;
  jest.mocked(readArticle).mockImplementationOnce(
    () =>
      new Promise((yes) => {
        stale = yes;
      }),
  );
  await act(async () => {
    tree = create(<GuideScreen />);
  });
  expect(tree.root.findByType(Segments).props.value).toBe('Local');
  expect(readArticle).toHaveBeenLastCalledWith('local', 'en');
  open();
  expect(Linking.openURL).toHaveBeenLastCalledWith(docsPageUrl('guide/local-server'));
  await act(async () => {
    tree.root.findByType(Segments).props.onChange('RunPod');
  });
  await act(async () => {
    stale('old');
    jest.advanceTimersByTime(5000);
  });
  expect(status()).toEqual([]);
  expect(text().props.markdown).toBe('runpod en');
  expect(tree.root.findByType(TabView).props.animationEnabled).toBe(true);
  open();
  expect(Linking.openURL).toHaveBeenLastCalledWith(docsPageUrl(connectionGuidePath('runpod', 'en')));
  await act(async () => {
    tree.root.findByProps({ testID: 'article-language' }).props.onPress();
  });
  expect(text().props.markdown).toBe('runpod zh');
  open();
  expect(Linking.openURL).toHaveBeenLastCalledWith(docsPageUrl(connectionGuidePath('runpod', 'zh')));
  const before = text();
  jest.mocked(useMotionReduced).mockReturnValue(true);
  act(() => tree.update(<GuideScreen />));
  const pager = tree.root.findByType(TabView);
  expect(pager.props.animationEnabled).toBe(false);
  expect(pager.props.swipeEnabled).not.toBe(false);
  expect(text()).toBe(before);
  await act(async () => {
    pager.props.onIndexChange(1);
  });
  expect(text().props.markdown).toBe('remote zh');
  jest.mocked(useMotionReduced).mockReturnValue(false);
  act(() => tree.update(<GuideScreen />));
  expect(tree.root.findByType(TabView).props.animationEnabled).toBe(true);
  expect(tree.root.findByType(Segments).props.value).toBe('Remote');
  open();
  expect(Linking.openURL).toHaveBeenLastCalledWith(docsPageUrl('zh/guide/remote-server'));
});

test('the guide keeps its place while helping or adding, leaving for Studio only after a saved connection', async () => {
  await act(async () => {
    tree = create(<GuideScreen />);
  });
  await act(async () => {
    tree.root.findByType(Segments).props.onChange('Remote');
  });
  const before = text();
  tree.root.findByProps({ testID: 'guide-assistant' }).props.onPress();
  expect(router.push).toHaveBeenCalledWith({ pathname: '/agent', params: { task: 'connect' } });
  tree.root.findByProps({ testID: 'guide-add' }).props.onPress();
  expect(mockPresent).toHaveBeenCalledTimes(1);
  expect(router.dismissTo).not.toHaveBeenCalled();
  expect(text()).toBe(before);
  tree.root.findByProps({ testID: 'added' }).props.onAdded('new');
  expect(mockSelect).toHaveBeenCalledWith('new');
  expect(router.dismissTo).toHaveBeenCalledWith('/');
});
