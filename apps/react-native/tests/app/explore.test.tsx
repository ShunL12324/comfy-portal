import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Keyboard, useWindowDimensions } from 'react-native';
import EnvironmentsScreen from '@/app/explore';
import EnvironmentScreen from '@/app/templates/[id]';
import { AppBar } from '@/components/layout/app-bar';
import { EmptyState } from '@/components/self-ui/empty-state';
import { Action, Copy, Segments } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { FilterChips } from '@/components/ui/design-system/filter-chips';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { EnvironmentMenu } from '@/features/cloud/components/environment-menu';
import { EnvironmentPage } from '@/features/cloud/components/environment-page';
import { EnvironmentResourceSheet } from '@/features/cloud/components/environment-resource-sheet';
import { AddResourceSheet } from '@/features/cloud/components/add-resource-sheet';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { showToast } from '@/utils/toast';
import { pauseEnvironmentWrite } from '../support/environment-write';

const mockIsFocused = jest.fn(() => true);
const mockScrollToOffset = jest.fn();
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('expo-router/react-navigation', () => ({ useNavigation: () => ({ isFocused: mockIsFocused }) }));
jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    canGoBack: jest.fn(() => true),
    dismissTo: jest.fn(),
  },
  useRouter: () => jest.requireMock('expo-router').router,
  useLocalSearchParams: () => ({ id: 'studio' }),
}));
jest.mock('react-native-reanimated', () => {
  const React = jest.requireActual('react');
  const FlatList = React.forwardRef(function SmallWindow(
    { data, keyExtractor, renderItem, ListHeaderComponent, ListEmptyComponent, ListFooterComponent }: any,
    ref: any,
  ) {
    React.useImperativeHandle(ref, () => ({ scrollToOffset: mockScrollToOffset }));
    return (
      <>
        {ListHeaderComponent}
        {data.slice(0, 8).map((item: unknown, index: number) => (
          <React.Fragment key={keyExtractor(item, index)}>{renderItem({ item, index })}</React.Fragment>
        ))}
        {!data.length && ListEmptyComponent}
        {ListFooterComponent}
      </>
    );
  });
  return { __esModule: true, default: { FlatList } };
});
jest.mock('@/components/layout/app-bar', () => ({
  AppBar: ({ rightElement, bottomElement }: any) => (
    <>
      {rightElement}
      {bottomElement}
    </>
  ),
}));
jest.mock('@/components/layout/floating-bar-page', () => ({
  useFloatingBar: () => ({ insets: { top: 11, bottom: 34 } }),
  FloatingBarPage: ({ bar, children }: any) => (
    <>
      {bar}
      {children}
    </>
  ),
}));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: ({ action }: any) => action ?? null }));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: () => null }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: () => null,
  Action: () => null,
  StateIcon: () => null,
  Segments: () => null,
  Row: ({ children }: any) => children,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: ({ children }: any) => children }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: ({ children }: any) => children }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ContentGroup: ({ children }: any) => children,
  ItemRow: () => null,
  SheetLoading: () => null,
}));
jest.mock('@/components/ui/design-system/use-undo', () => ({ useUndo: () => ({}) }));
jest.mock('@/components/ui/design-system/undo-bar', () => ({ UndoBar: () => null }));
jest.mock('@/components/ui/design-system/filter-chips', () => ({ FilterChips: () => null }));
jest.mock('@/components/ui/design-system/motion', () => ({ useRowTransitions: () => ({ layout: 'move' }) }));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchField: () => null, SearchNoMatch: () => null }));
jest.mock('@/features/cloud/components/environment-menu', () => ({
  EnvironmentMenu: () => null,
  copyFailure: () => 'Couldn’t save a copy',
}));
jest.mock('@/features/cloud/components/environment-resource-sheet', () => ({ EnvironmentResourceSheet: () => null }));
jest.mock('@/features/cloud/components/add-resource-sheet', () => ({ AddResourceSheet: () => null }));
jest.mock('@/features/workflow/components/import-workflow-modal', () => ({ AddWorkflowSheet: () => null }));
jest.mock('@/hooks/use-floating-insets', () => ({ indicatorInsets: () => ({}) }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'copy' }));

const studio = {
  id: 'studio',
  name: 'Qwen Image · Winter editorial in daylight',
  description: 'Winter location studies with consistent framing.',
  models: [
    { type: 'diffusion_models', url: 'https://example.org/a.safetensors' },
    { type: 'text_encoders', url: 'https://example.org/b.safetensors' },
  ],
  extensions: ['https://github.com/cubiq/ComfyUI_essentials'],
  workflows: [
    { name: 'Cabin', data: { '1': { id: '1', class_type: 'Example', _meta: undefined, inputs: { seed: 1 } } } },
  ],
  createdAt: '2026-12-13',
  updatedAt: '2026-12-13',
};
const night = { ...studio, id: 'night', name: 'Qwen Image · Winter editorial at night' };
const example = { ...studio, id: 'sample', exampleId: 'example-qwen', name: 'Qwen Image' };
const store = useEnvironmentStore.getState;
let tree: ReactTestRenderer;
const render = (component: React.ReactElement) => {
  act(() => {
    tree = create(component);
  });
};
const button = (testID: string) => tree.root.findAllByType(Action).find((item) => item.props.testID === testID)!.props;
const rows = () => tree.root.findAllByType(PressSurface).map((row) => row.props);
const labels = () => rows().map((row) => row.accessibilityLabel);
const search = () => tree.root.findByType(SearchField).props;
const list = (id: string) => tree.root.findByProps({ testID: id }).props;
const selected = () => tree.root.findByType(EnvironmentResourceSheet).props;
const dimensions = (height = 844, width = 390, fontScale = 1) =>
  jest.mocked(useWindowDimensions).mockReturnValue({ height, width, scale: 3, fontScale });

beforeEach(async () => {
  jest.clearAllMocks();
  mockIsFocused.mockReturnValue(true);
  dimensions();
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({
    favorites: [],
    environments: [example, studio, night],
    seededExamples: ['example-qwen'],
  });
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('groups saved rows first, keeps near-identical endings visible, and opens an exact local identifier', () => {
  render(<EnvironmentsScreen />);
  const bar = tree.root.findByType(AppBar).props;
  expect(bar).toMatchObject({ title: 'Environments', showBack: true });
  expect(bar.titleElement).toBeUndefined();
  expect(bar.bottomElement).toBeFalsy();
  expect(tree.root.findAllByType(SearchField)).toHaveLength(0);
  expect(labels()).toEqual(['Open ' + studio.name, 'Open ' + night.name, 'Open Qwen Image · Example']);
  const lines = tree.root.findAllByType(Copy);
  expect(lines.map((line) => line.props.children)).toEqual([
    'Saved',
    studio.name,
    night.name,
    'Examples',
    example.name,
  ]);
  for (const line of lines) expect(line.props.numberOfLines).toBeUndefined();
  for (const row of rows()) {
    expect(row.style.minHeight).toBeGreaterThanOrEqual(44);
    expect(row.outerStyle.marginVertical * 2).toBeGreaterThanOrEqual(8);
  }
  act(() => rows()[1].onPress());
  expect(router.push).toHaveBeenCalledWith({ pathname: '/templates/[id]', params: { id: 'night' } });
  act(() => rows()[0].onAccessibilityAction({ nativeEvent: { actionName: 'longpress' } }));
  expect(tree.root.findByType(EnvironmentMenu).props.id).toBe('studio');
});

it('filters a long library beyond its first window, resets empty results and restores the previous scroll position', () => {
  jest.useFakeTimers();
  useEnvironmentStore.setState({
    environments: Array.from({ length: 350 }, (_, i) => ({ ...studio, id: 'entry-' + i, name: 'Winter ' + i })),
  });
  render(<EnvironmentsScreen />);
  const data = list('environment-list');
  expect(data.data).toHaveLength(350);
  expect(rows()).toHaveLength(8);
  act(() => data.onScroll({ nativeEvent: { contentOffset: { y: 725 } } }));
  act(() => button('environments-search').onPress());
  expect(search()).toMatchObject({ autoFocus: true, cancel: 'never', label: 'Search environments' });
  act(() => search().onChange('Winter 346'));
  act(() => jest.advanceTimersByTime(35));
  expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  expect(labels()).toEqual(['Open Winter 346']);
  act(() => search().onChange('missing'));
  const dismiss = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
  act(() => tree.root.findByType(SearchNoMatch).props.onClear());
  expect(dismiss).toHaveBeenCalledTimes(1);
  dismiss.mockRestore();
  expect(search().value).toBe('');
  expect(rows()).toHaveLength(8);
  act(() => button('environments-search').onPress());
  act(() => jest.advanceTimersByTime(35));
  expect(mockScrollToOffset).toHaveBeenLastCalledWith({ offset: 725, animated: false });
  expect(tree.root.findAllByType(SearchField)).toHaveLength(0);
});

it('shows a retry instead of an empty library when storage fails and recovers without writing', async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('private detail'));
  await useEnvironmentStore.persist.rehydrate();
  jest.clearAllMocks();
  render(<EnvironmentsScreen />);
  expect(rows()).toHaveLength(0);
  expect(tree.root.findAllByProps({ testID: 'environment-add' })).toHaveLength(0);
  const retry = tree.root.findByType(EmptyState).props;
  expect(retry.title).toBe('Couldn’t read environments');
  expect(retry.title).not.toContain('private detail');
  await act(async () => button('environment-read-retry').onPress());
  expect(labels()).toContain('Open ' + studio.name);
  expect(button('environment-add').disabled).toBe(false);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
});

it('filtering and returning from an assistant preserve the query and refresh only the saved data', async () => {
  dimensions();
  render(<EnvironmentScreen />);
  expect(tree.root.findByType(AppBar).props.title).toBe('Environment');
  expect(labels()).toEqual(['Open a.safetensors', 'Open b.safetensors', 'Open ComfyUI_essentials', 'Open Cabin']);
  expect(button('environment-add-resource').children).toBe('Add resource');
  expect(tree.root.findAllByType(OptionSelector)).toHaveLength(0);
  act(() => button('environment-resource-search').onPress());
  expect(search().autoFocus).toBe(true);
  const choose = (key: string) => act(() => tree.root.findByType(FilterChips).props.onChange(key));
  choose('models');
  act(() => tree.root.findByType(OptionSelector).props.onChange('text_encoders'));
  expect(labels()).toEqual(['Open b.safetensors']);
  choose('workflows');
  expect(tree.root.findAllByType(OptionSelector)).toHaveLength(0);
  choose('models');
  expect(labels()).toHaveLength(2);
  choose('all');
  act(() => search().onChange('cabin'));
  act(() => button('environment-menu').onPress());
  const menu = tree.root.findByType(EnvironmentMenu).props;
  expect(menu.id).toBe('studio');
  act(() => menu.onClose());
  await act(async () =>
    store().updateEnvironment('studio', { workflows: [{ ...studio.workflows[0], name: 'Cabin at dusk' }] }),
  );
  expect(search().value).toBe('cabin');
  expect(labels()).toEqual(['Open Cabin at dusk']);
  act(() => rows()[0].onPress());
  expect(selected().selected.workflow).toBe(store().getEnvironment('studio')!.workflows[0]);
  act(() => selected().onClose());
  expect(search().value).toBe('cabin');
  act(() => button('environment-resource-search').onPress());
  expect(labels()).toHaveLength(4);
});

it.each([true, false])(
  'waits for one real copy write and navigates only if its source is still focused (%s)',
  async (focused) => {
    dimensions();
    render(<EnvironmentPage id="sample" />);
    const disk = pauseEnvironmentWrite();
    const copy = button('environment-save-copy').onPress;
    let saving!: Promise<void[]>;
    act(() => {
      saving = Promise.all([copy(), copy()]);
    });
    await disk.started;
    expect(button('environment-save-copy').loading).toBe(true);
    expect(router.replace).not.toHaveBeenCalled();
    expect(showToast.success).not.toHaveBeenCalled();
    mockIsFocused.mockReturnValue(focused);
    await act(async () => {
      disk.finish();
      await saving;
    });
    expect(router.replace).toHaveBeenCalledTimes(focused ? 1 : 0);
    if (focused) expect(router.replace).toHaveBeenCalledWith({ pathname: '/templates/[id]', params: { id: 'copy' } });
    expect(store().environments).toHaveLength(4);
    expect(store().getEnvironment('sample')).toBe(example);
    expect(store().getEnvironment('copy')?.exampleId).toBeUndefined();
    expect(store().getEnvironment('copy')?.workflows[0]).not.toBe(example.workflows[0]);
  },
);

it('a failed example copy remains retryable and leaves its original unchanged', async () => {
  dimensions();
  render(<EnvironmentPage id="sample" />);
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('private detail'));
  await act(async () => button('environment-save-copy').onPress());
  expect(button('environment-save-copy').loading).toBe(false);
  expect(store().environments).toHaveLength(3);
  expect(router.replace).not.toHaveBeenCalled();
  expect(showToast.error).toHaveBeenCalledWith('Couldn’t save a copy');
  expect(store().getEnvironment('sample')).toBe(example);
  await act(async () => button('environment-save-copy').onPress());
  expect(router.replace).toHaveBeenCalledTimes(1);
  expect(store().environments).toHaveLength(4);
});

it.each([
  [390, 844, 1, false],
  [690, 320, 1, true],
  [320, 640, 2, true],
] as const)(
  'keeps exactly one reachable footer in a %s × %s window at text scale %s',
  (width, height, scale, compact) => {
    dimensions(height, width, scale);
    render(<EnvironmentScreen />);
    const action = tree.root.findAllByType(Action).filter((row) => row.props.testID === 'environment-add-resource');
    expect(action).toHaveLength(1);
    const resourceList = list('environment-resource-list');
    expect(!!resourceList.ListFooterComponent).toBe(compact);
    expect(resourceList.contentContainerStyle.paddingBottom).toBe(compact ? 50 : 0);
  },
);

it('keeps the original missing filename and direct links on the real page without opening a second editor for an example', () => {
  dimensions();
  const link = { resource: 'models', file: 'source.safetensors' };
  render(<EnvironmentPage id="studio" link={link} />);
  expect(search().autoFocus).toBe(false);
  expect(tree.root.findByType(AddResourceSheet).props).toMatchObject({
    expected: link.file,
    environmentId: 'studio',
    model: true,
  });
  act(() => tree.update(<EnvironmentPage id="sample" link={link} />));
  expect(tree.root.findAllByType(AddResourceSheet)).toHaveLength(0);
  expect(button('environment-save-copy').children).toBe('Save a copy');
  act(() => tree.update(<EnvironmentPage id="studio" link={{ resource: 'workflows', open: 'Cabin' }} />));
  expect(selected().selected.workflow).toBe(studio.workflows[0]);
  act(() => tree.root.findByType(AppBar).props.onBack());
  expect(router.back).toHaveBeenCalledTimes(1);
});

it.each([
  [320, 740, 1],
  [390, 844, 1.5],
])('keeps a readable title above search in a %s × %s window at scale %s', (width, height, scale) => {
  dimensions(height, width, scale);
  render(<EnvironmentsScreen />);
  const titles = () => tree.root.findAllByType(Copy).filter((copy) => copy.props.children === 'Environments');
  expect(titles()).toHaveLength(1);
  expect(titles()[0].props).toMatchObject({ size: 'heading', accessibilityRole: 'header' });
  act(() => button('environments-search').onPress());
  expect(search().label).toBe('Search environments');
  expect(titles()).toHaveLength(1);
});

it('makes room for search in a short window and restores the title on close', () => {
  dimensions(320, 690);
  render(<EnvironmentsScreen />);
  const title = () => !tree.root.findByType(AppBar).props.titleElement;
  expect(title()).toBe(true);
  act(() => button('environments-search').onPress());
  expect(title()).toBe(false);
  expect(search().label).toBe('Search environments');
  act(() => button('environments-search').onPress());
  expect(title()).toBe(true);
});

test('keeps the search while switching between matching favorites and the whole collection', () => {
  useEnvironmentStore.setState({ favorites: [night.id] });
  render(<EnvironmentsScreen />);
  act(() => button('environments-search').onPress());
  act(() => search().onChange('Winter'));
  const select = (value: string) => tree.root.findByType(Segments).props.onChange(value);
  act(() => select('Favorites'));
  expect(labels()).toEqual(['Open ' + night.name + ' · Favorite']);
  act(() => select('All'));
  expect(labels()).toEqual(['Open ' + studio.name, 'Open ' + night.name + ' · Favorite', 'Open Qwen Image · Example']);
  expect(search().value).toBe('Winter');
});
