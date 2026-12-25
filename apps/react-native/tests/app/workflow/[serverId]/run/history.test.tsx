import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { FlatList, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaInsetsContext, SafeAreaProvider } from 'react-native-safe-area-context';
import { designTokens as t } from '@/constants/design-tokens';
import HistoryGalleryPage from '@/app/workflow/[serverId]/run/history';
import { MediaDeletionError } from '@/features/gallery/utils/media-deletion';
import { GRID_TOP, MIN_HEADING_HEIGHT, GAP } from '@/features/generation/utils/run-history';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { formatDateTime } from '@/utils/format';
import { useHistoryTarget } from '@/features/generation/components/history-target';

let mockFromRun: string | undefined;
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCanGoBack = jest.fn();
let mockFontScale = 1;
const mockRead = jest.fn();
const mockRemove = jest.fn();

jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ serverId: 's', workflowId: 'w', fromRun: mockFromRun }),
  useRouter: () => ({ back: mockBack, canGoBack: mockCanGoBack, replace: mockReplace }),
}));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  // The sheet can be narrow even in a wide window.
  default: () => ({ width: 1024, height: 768, scale: 2, fontScale: mockFontScale }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: any) => select({ workflow: [{ id: 'w', serverId: 's', name: 'Highlands' }] }),
}));
jest.mock('@/services/image-storage', () => ({
  getGeneratedMedia: (...args: string[]) => mockRead(...args),
  deleteGeneratedMedia: (urls: string[], ids?: string[]) => mockRemove(urls, ids),
}));
jest.mock('@/components/ui/design-system/interaction-motion', () =>
  jest.requireActual('@/components/ui/design-system/media-grid-motion'),
);
jest.mock('@/features/gallery/hooks/use-media-tile-rects', () => ({
  useMediaTileRects: () => ({ listRef: { current: null } }),
}));
jest.mock('@/features/gallery/components/media-selection-app-bar', () => ({ MediaSelectionAppBar: 'Bar' }));
jest.mock('@/features/gallery/components/media-viewer/use-media-viewer-actions', () => ({ useCanShare: () => true }));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: 'Viewer' }));
jest.mock('@/features/gallery/components/media-tile', () => ({ MediaTile: 'Tile' }));
jest.mock('@/services/media-library', () => ({}));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/utils/toast', () => ({ AppToast: () => null, showToast: { error: jest.fn() } }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  SafeAreaView: 'LocalInsets',
}));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: 'Provider' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'Empty' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  Row: 'Row',
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: 'Close' }));
jest.mock('@/components/ui/design-system/bar-actions', () => ({ BarText: 'Select' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ SheetLoading: 'Reading' }));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchField: 'SearchField' }));
jest.mock('@/constants/icons', () => ({}));

const asset = (id: string, promptId = 'p', timestamp = '2026-09-13T11:15:00Z'): MediaAsset => ({
  id,
  path: id,
  serverId: 's',
  workflowId: 'w',
  kind: id.endsWith('.mp4') ? 'video' : 'image',
  metadata: { timestamp, promptId, originalUrl: '' },
});
let view: ReactTestRenderer;
const list = () => view.root.findByType(FlatList);
const grid = () => list().props;
// Deliver the row frames that Yoga would give FlatList, then ask the real
// list to scroll to each measured row. Only the native scroll is replaced.
function checkOffsets(width: number, heights: number[]) {
  const cells = view.root.findAll((node) => node.props.onLayout && node.props.onFocusCapture, { deep: false });
  expect(cells).toHaveLength(heights.length);
  const scroll = jest.spyOn(view.root.findByType(ScrollView).instance, 'scrollTo').mockImplementation(() => {});
  let top = GRID_TOP;
  cells.forEach((cell, index) => {
    const height = heights[index];
    act(() => cell.props.onLayout({ nativeEvent: { layout: { x: 0, y: top, width, height } } }));
    act(() => list().instance.scrollToIndex({ index, animated: false }));
    expect(scroll).toHaveBeenLastCalledWith({ y: top, animated: false });
    top += height;
  });
  scroll.mockRestore();
}
const tiles = () => view.root.findAllByType('Tile' as any).map((node) => node.props);
const byType = (type: string) => view.root.findByType(type as any).props;
const bar = () => byType('Bar');
const measure = (width = 352) => act(() => grid().onLayout({ nativeEvent: { layout: { width, height: 640 } } }));
async function render(Page = HistoryGalleryPage) {
  await act(async () => {
    view = create(
      <SafeAreaInsetsContext.Provider value={{ top: 62, bottom: 34, left: 0, right: 0 }}>
        <Page />
      </SafeAreaInsetsContext.Provider>,
    );
  });
}
beforeEach(() => {
  useMediaStore.setState({ assets: [] });
  mockFontScale = 1;
  mockRead.mockReset();
  mockRemove.mockReset();
  mockBack.mockClear();
  mockReplace.mockClear();
  mockCanGoBack.mockReturnValue(true);
  mockFromRun = undefined;
});
afterEach(() => act(() => view?.unmount()));

test('History measures local safe area and leaves the bottom to the grid or the selecting toolbar', async () => {
  mockRead.mockResolvedValueOnce([asset('a')]);
  await render();
  const sheet = view.root.findByType(SafeAreaProvider);
  expect(sheet.findByType('LocalInsets' as never).props.edges).toEqual(['top', 'left', 'right']);
  const onInsetsChange = sheet.findAll((child) => !!child.props.onInsetsChange, { deep: false })[0].props
    .onInsetsChange;
  const padding = () => StyleSheet.flatten(grid().contentContainerStyle);
  const layout = (width: number, side: number, bottom: number) => {
    act(() =>
      onInsetsChange({
        nativeEvent: {
          insets: { top: 0, bottom, left: side, right: side },
          frame: { x: 0, y: 0, width, height: 600 },
        },
      }),
    );
    measure(width - 2 * (side + t.layout.gutter));
  };
  expect(padding().paddingBottom).toBe(t.layout.section + 34);
  layout(320, 0, 0);
  expect(padding()).toMatchObject({ paddingTop: GRID_TOP, paddingBottom: t.layout.section });
  expect(grid().automaticallyAdjustContentInsets).toBe(false);
  expect(grid().contentInsetAdjustmentBehavior).toBe('never');
  expect(bar()).toMatchObject({ subtitle: 'Highlands', layout: 'count' });
  act(() => bar().idleRightElement.props.onPress());
  act(() => bar().selection.toggleAll());
  layout(852, 62, 20);
  expect(padding()).toMatchObject({ paddingTop: GRID_TOP, paddingBottom: t.layout.section });
  expect(bar().layout).toBe('regular');
  expect(bar().selection.selected).toEqual(['a']);
  expect(mockRead).toHaveBeenCalledTimes(1);
  act(() => bar().selection.end());
  expect(mockBack).not.toHaveBeenCalled();
  expect(padding().paddingBottom).toBe(t.layout.section + 20);
  act(() => bar().onBack());
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test('large text uses two lines throughout selection on a narrow page', async () => {
  mockFontScale = 1.3;
  mockRead.mockResolvedValueOnce([asset('a'), asset('b')]);
  await render();
  measure(320 - t.layout.gutter * 2);
  act(() => bar().selection.begin());
  expect(bar().layout).toBe('stacked');
  act(() => bar().selection.toggleAll());
  expect(bar().layout).toBe('stacked');
  expect(bar().selection.selected).toHaveLength(2);
});

test('closing an empty page opened directly keeps the former Back fallback to Studio', async () => {
  mockCanGoBack.mockReturnValue(false);
  mockRead.mockResolvedValueOnce([]);
  await render();
  expect(bar().idleRightElement).toBeFalsy();
  act(() => bar().onBack());
  expect(mockReplace).toHaveBeenCalledWith('/');
  expect(mockBack).not.toHaveBeenCalled();
});

test('one failed read reaches Retry and waits. Only the explicit press reads again', async () => {
  mockRead.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([asset('a')]);
  await render();
  expect(mockRead).toHaveBeenCalledTimes(1);
  expect(mockRead).toHaveBeenCalledWith('s', 'w');
  const retry = byType('Empty').action.props;
  expect(byType('Empty').title).toBe('Couldn’t load history');
  expect(retry.children).toBe('Retry');
  expect(view.root.findAllByType('Reading' as any)).toHaveLength(0);
  await act(async () => retry.onPress());
  measure();
  expect(mockRead).toHaveBeenCalledTimes(2);
  expect(tiles().map((t) => t.uri)).toEqual(['a']);
  expect(view.root.findAllByProps({ testID: 'history-read-error' })).toHaveLength(0);
});

test('three columns measured in rows, distinct labels at the same clock time, a viewer per prompt', async () => {
  const items = Array.from({ length: 7 }, (_, i) => asset(String(i)));
  mockRead.mockResolvedValueOnce([...items, asset('clip.mp4', 'other')]);
  await render();
  expect(tiles()).toHaveLength(0);
  measure();
  expect(bar().subtitle).toBe('Highlands');
  expect(tiles()).toHaveLength(8);
  const { initialNumToRender, maxToRenderPerBatch } = grid();
  expect([initialNumToRender, maxToRenderPerBatch]).toEqual([8, 4]);
  const size = (352 - 2 * GAP) / 3;
  expect(new Set(tiles().map((t) => t.size))).toEqual(new Set([size]));
  expect(new Set(tiles().map((t) => t.description)).size).toBe(8);
  expect(tiles()[0].height).toBeCloseTo((size * 5) / 4);
  const pitch = tiles()[0].height + GAP;
  checkOffsets(352, [MIN_HEADING_HEIGHT + pitch, pitch, pitch, MIN_HEADING_HEIGHT + pitch]);
  act(() => tiles()[4].onPress('4'));
  expect(byType('Viewer')).toMatchObject({ visible: true, initialIndex: 4 });
  expect(byType('Viewer').items.map((item: MediaAsset & { uri: string }) => item.uri)).toEqual(items.map((t) => t.id));
  act(() => byType('Viewer').onClose());
  act(() => tiles()[7].onPress('clip.mp4'));
  expect(byType('Viewer')).toMatchObject({
    visible: true,
    initialIndex: 0,
    items: [{ uri: 'clip.mp4', kind: 'video' }],
  });
  measure(298);
  expect(tiles()[6].size).toBeCloseTo((298 - 2 * GAP) / 3);
});

test('large text keeps two times, actions and measured groups intact around Select and Done', async () => {
  mockFontScale = 2;
  const show = jest.fn();
  function Editor() {
    mockFromRun = useHistoryTarget('s', 'w', show);
    return <HistoryGalleryPage />;
  }
  const at = (minute: number) => new Date(new Date().setHours(16, minute, 0, 0));
  const dates = [at(41), at(39), new Date(new Date().getFullYear() - 1, 8, 28, 23, 59)];
  const names = dates.map((date) => formatDateTime(date));
  mockRead.mockResolvedValueOnce(dates.map((date, i) => asset(`image-${i}`, `run-${i}`, date.toISOString())));
  await render(Editor);
  measure(280);
  const headers = () =>
    view.root.findAllByType('Copy' as any).filter((node) => node.props.accessibilityRole === 'header');
  const actions = () =>
    view.root.findAllByType('Action' as any).filter((node) => node.props.label?.startsWith('Open run'));
  expect(headers()).toHaveLength(3);
  expect(names[0]).not.toBe(names[1]);
  headers().forEach(({ props, parent }, i) => {
    expect(props.numberOfLines).toBeUndefined();
    expect(props.children[0]).toMatch(/ · \d\d:\d\d$/);
    expect(props.children[1].props.children).toBe(' · 1 file');
    expect(props.accessibilityLabel).toBe(names[i] + ', 1 file');
    expect(parent?.props.style).toMatchObject({ flexWrap: 'wrap', paddingBottom: GAP });
    expect(actions()[i].props).toMatchObject({
      children: 'Open run →',
      label: `Open run, ${names[i]}, item ${i + 1}`,
      disabled: false,
    });
  });
  // Three independently measured headings: time and button on separate
  // lines, followed by a date that wraps across one more line.
  const pitch = tiles()[0].height + GAP;
  // Simulate large text wrapping under a narrow page header.
  const heading = 44 + 60 + GAP;
  const heights = [pitch + heading, pitch + heading, pitch + heading + 44];
  checkOffsets(280, heights);
  act(() => bar().selection.begin());
  actions().forEach(({ props, parent }) => {
    expect(props.disabled).toBe(true);
    expect(props.onPress).toBeUndefined();
    expect(parent?.props).toMatchObject({ 'aria-hidden': true, pointerEvents: 'none' });
  });
  expect(show).not.toHaveBeenCalled();
  act(() => bar().selection.end());
  checkOffsets(280, heights);
  act(() => actions()[1].props.onPress());
  act(() => actions()[0].props.onPress());
  expect(show.mock.calls.map(([run]) => run.ids)).toEqual([['image-1'], ['image-0']]);
  expect(mockRead).toHaveBeenCalledTimes(1);
});

test('a partial delete followed by a failed index read keeps only failed items selected and retryable', async () => {
  mockRead
    .mockResolvedValueOnce([asset('a'), asset('b'), asset('gone'), asset('c')])
    .mockRejectedValueOnce(new Error('read failed'))
    .mockResolvedValueOnce([asset('c')]);
  let reject!: (reason: Error) => void;
  mockRemove
    .mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    )
    .mockResolvedValueOnce(undefined);
  await render();
  measure();
  act(() => tiles()[0].onLongPress('a'));
  act(() => {
    tiles()[1].onPress('b');
    tiles()[2].onPress('gone');
  });
  act(() => bar().actions.run('delete'));
  let deletion!: Promise<void>;
  act(() => {
    deletion = bar().actions.confirmDelete();
  });
  expect(tiles().every((t) => t.disabled)).toBe(true);
  expect(tiles().map((t) => t.removing)).toEqual([true, true, true, false]);
  await act(async () => {
    reject(new MediaDeletionError(['b']));
    await deletion;
  });
  expect(mockRemove).toHaveBeenCalledWith(['a', 'b', 'gone'], ['a', 'b', 'gone']);
  expect(tiles().map((t) => t.uri)).toEqual(['b', 'c']);
  expect(tiles()[0].move).toMatchObject({ x: tiles()[0].size + GAP, y: 0 });
  expect(bar().selection.selected).toEqual(['b']);
  expect(bar().actions.confirming).toBe(1);
  expect(bar().actions.deleteError).toMatch(/one item/i);
  expect(view.root.findByProps({ testID: 'history-read-error' }).findByType('Action' as any).props.children).toBe(
    'Retry',
  );
  await act(async () => bar().actions.confirmDelete());
  expect(mockRemove).toHaveBeenLastCalledWith(['b'], ['b']);
  expect(tiles().map((t) => t.uri)).toEqual(['c']);
  expect(bar().selection.active).toBe(false);
  expect(mockRead).toHaveBeenCalledTimes(3);
});

test('Open run sends only the chosen group back into the original mounted editor', async () => {
  const show = jest.fn();
  function Editor() {
    mockFromRun = useHistoryTarget('s', 'w', show);
    return <HistoryGalleryPage />;
  }
  mockRead.mockResolvedValueOnce([asset('a'), asset('b'), asset('other', 'q')]);
  await render(Editor);
  measure();
  act(() => view.root.findAllByType('Action' as any)[0].props.onPress());
  expect(show).toHaveBeenCalledWith(expect.objectContaining({ ids: ['a', 'b'] }));
  expect(mockBack).toHaveBeenCalledTimes(1);
});

test('Open run separates matching prompt IDs and filenames when a server address changes', async () => {
  const show = jest.fn();
  function Editor() {
    mockFromRun = useHistoryTarget('s', 'w', show);
    return <HistoryGalleryPage />;
  }
  const first = asset('a');
  const next = asset('b');
  first.metadata.sourceId = next.metadata.sourceId = '["same.png","","output"]';
  next.metadata.destination = 'b';
  mockRead.mockResolvedValueOnce([first, next]);
  await render(Editor);
  measure();
  const opens = view.root.findAllByType('Action' as any);
  expect(opens).toHaveLength(2);
  act(() => opens.forEach((button) => button.props.onPress()));
  expect(show.mock.calls.map(([run]) => run.ids)).toEqual([['a'], ['b']]);
  expect(show.mock.calls[0][0].key).not.toBe(show.mock.calls[1][0].key);
});

test('identical web addresses retain each saved id in the viewer and when opening a whole historical run', async () => {
  const show = jest.fn();
  function Editor() {
    mockFromRun = useHistoryTarget('s', 'w', show);
    return <HistoryGalleryPage />;
  }
  const newer = asset('new', 'same', '2026-10-14T08:00:00Z');
  const older = asset('old', 'same', '2026-10-13T08:00:00Z');
  const uri = 'https://studio.example/view?filename=same.png';
  newer.path = older.path = uri;
  newer.metadata.destination = 'revision-b';
  mockRead.mockResolvedValueOnce([newer, older]);
  await render(Editor);
  measure();
  const oldTile = tiles()[1];
  act(() => oldTile.onPress(oldTile.assetId ?? oldTile.uri));
  expect(byType('Viewer')).toMatchObject({ visible: true, items: [{ uri, kind: 'image', assetId: older.id }] });
  act(() => byType('Viewer').onClose());
  act(() => view.root.findAllByType('Action' as any)[1].props.onPress());
  expect(show.mock.calls[0][0].items).toMatchObject([{ assetId: older.id, url: uri }]);
});

test('a failed id remains the only retry target even if a newer run reuses its address', async () => {
  const shared = 'https://studio.example/view?filename=same.png';
  const older = { ...asset('older', 'p'), path: shared };
  const newer = { ...asset('newer', 'q'), path: shared };
  const success = asset('other');
  mockRead.mockResolvedValueOnce([older, success]).mockResolvedValueOnce([newer, older]).mockResolvedValueOnce([newer]);
  mockRemove.mockRejectedValueOnce(new MediaDeletionError([shared])).mockResolvedValueOnce(undefined);
  await render();
  measure();
  act(() => tiles()[0].onLongPress('older'));
  act(() => tiles()[1].onPress('other'));
  act(() => bar().actions.run('delete'));
  await act(async () => bar().actions.confirmDelete());
  expect(bar().selection.selected).toEqual(['older']);
  expect(tiles().map((tile) => tile.selected)).toEqual([false, true]);
  await act(async () => bar().actions.confirmDelete());
  expect(mockRemove).toHaveBeenLastCalledWith([shared], ['older']);
  expect(tiles().map((tile) => tile.assetId)).toEqual(['newer']);
});

test('a match opens the complete run including a file that reached the device while searching', async () => {
  const night = asset('night', 'r');
  night.metadata.outputNode = { id: '1', title: 'Evening' };
  const dawn = asset('dawn', 'r');
  const earlier = asset('earlier', 'old');
  mockRead.mockResolvedValueOnce([night, earlier]).mockResolvedValueOnce([night, dawn, earlier]);
  await render();
  measure();
  act(() => bar().onSearch());
  act(() => byType('SearchField').onChange('evening'));
  expect(tiles().map((t) => t.uri)).toEqual(['night']);
  await act(async () => {
    useMediaStore.setState({ assets: [dawn] });
  });
  expect(tiles().map((t) => t.uri)).toEqual(['night', 'dawn']);
  act(() => tiles()[1].onPress('dawn'));
  expect(byType('Viewer')).toMatchObject({ initialIndex: 1, items: [{ uri: 'night' }, { uri: 'dawn' }] });
  act(() => byType('Viewer').onClose());
  act(() => bar().onSearch());
  expect(tiles()).toHaveLength(3);
});
