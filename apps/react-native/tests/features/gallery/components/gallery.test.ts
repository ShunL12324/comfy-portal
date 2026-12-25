/**
 * The grid holds images and videos, and it must not draw before it is measured.
 */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { PressSurface } from '@/components/ui/design-system/press-surface';
import { deleteGeneratedMedia } from '@/services/image-storage';
import { saveToLibraryAsync } from '@/services/media-library';
import { ensureSavePermission } from '@/features/gallery/components/media-viewer/use-media-viewer-actions';
import { DAY_HEIGHT, GALLERY_GAP } from '@/features/gallery/utils/gallery-grid';
import { Gallery } from '@/features/gallery/components/gallery';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// Text primitives return their children joined. They deliberately avoid
// `createElement`: NativeWind's Babel transform rewrites those against a
// module-scope helper that Jest's mock hoisting rejects.
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: ({ children }: any) =>
    ([] as any[])
      .concat(children)
      .filter((child) => child !== null && child !== undefined && child !== false)
      .join(''),
  Action: () => null,
  DesignColorProvider: ({ children }: any) => children ?? null,
  useDesign: () => ({ paper: '#fff', well: '#eee', raised: '#ddd', muted: '#999', ink: '#000' }),
}));
// Reanimated's timing and reduced-motion changes have dedicated interaction-motion tests.
jest.mock('@/components/ui/design-system/interaction-motion', () => ({
  ...jest.requireActual('@/components/ui/design-system/media-grid-motion'),
  SelectionMotion: ({ children }: { children: unknown }) => children,
}));
jest.mock('@/components/ui/design-system/search-field', () => ({
  SearchField: 'SearchField',
  SearchNoMatch: 'SearchNoMatch',
}));
jest.mock('@/components/ui/design-system/filter-chips', () => ({ FilterChips: () => null }));
// The tile's press surface, as a plain Pressable (the real one pulls in Gluestack's ESM pressable).
jest.mock('@/components/ui/design-system/press-surface', () => {
  const { createElement } = jest.requireActual('react');
  const { Pressable } = jest.requireActual('react-native');
  return {
    PressSurface: ({ children, outerStyle: _o, feedback: _f, radius: _r, ...props }: Record<string, unknown>) =>
      createElement(Pressable, props, children),
  };
});
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
// Stills have their own service tests. A native completion must not outlive the rendered test grid.
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: () => undefined }));
jest.mock('expo-video', () => ({ useVideoPlayer: () => ({}), VideoView: () => null }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: () => null }));
jest.mock('@/features/gallery/components/media-selection-app-bar', () => ({ MediaSelectionAppBar: () => null }));
jest.mock('@/components/ui/design-system/bar-actions', () => ({ BarText: () => null }));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: ({ bar, children }: any) =>
    jest.requireActual('react').createElement(jest.requireActual('react').Fragment, null, bar, children),
  useFloatingBar: () => ({ insets: { top: 16, bottom: 0 }, floating: { top: 0, bottom: 0 }, onBarLayout: () => {} }),
}));
jest.mock('@/features/gallery/components/media-viewer/use-media-viewer-actions', () => ({
  useCanShare: () => true,
  ensureSavePermission: jest.fn(),
}));
jest.mock('@/services/media-library', () => ({ saveToLibraryAsync: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('expo-haptics', () => ({ selectionAsync: async () => {} }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ IdentityTile: () => null }));
jest.mock('@/services/image-storage', () => ({
  pruneMissingMedia: async () => {},
  deleteGeneratedMedia: jest.fn(),
}));

const asset = (id: string, kind: MediaAsset['kind']): MediaAsset => ({
  id,
  serverId: 'server-1',
  workflowId: 'binding-1',
  kind,
  path: `file:///media-v2/${id}.${kind === 'video' ? 'mp4' : 'png'}`,
  metadata: { timestamp: '2026-09-11T00:00:00Z', workflow: {} as any, originalUrl: '' },
});

function texts(renderer: ReactTestRenderer): string[] {
  const found: string[] = [];
  const walk = (node: any) => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') return void found.push(node);
    if (Array.isArray(node)) return node.forEach(walk);
    walk(node.children);
  };
  walk(renderer.toJSON());
  return found;
}

/**
 * Tiles, read off the rendered output rather than the element tree: a Pressable
 * appears several times up the tree carrying the same accessibility props.
 */
function tiles(renderer: ReactTestRenderer): any[] {
  const found: any[] = [];
  const walk = (node: any) => {
    if (node === null || node === undefined || typeof node === 'string') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if (node.props?.accessibilityRole === 'button') found.push(node);
    walk(node.children);
  };
  walk(renderer.toJSON());
  return found;
}

/** The square a tile was laid out at: its frame, the view around the button (the grid measures it for the viewer). */
function tileWidth(renderer: ReactTestRenderer): number {
  let frame: any;
  const walk = (node: any) => {
    if (frame || node === null || node === undefined || typeof node === 'string') return;
    if (Array.isArray(node)) return node.forEach(walk);
    if ((node.children ?? []).some((child: any) => child?.props?.accessibilityRole === 'button')) frame = node;
    walk(node.children);
  };
  walk(renderer.toJSON());
  return ([] as any[]).concat(frame.props.style).find((entry) => entry && typeof entry.width === 'number').width;
}

function measure(renderer: ReactTestRenderer, width: number) {
  const laidOut = renderer.root.findAll((node) => typeof node.props?.onLayout === 'function', { deep: true });
  act(() => laidOut[0].props.onLayout({ nativeEvent: { layout: { width, height: 800 } } }));
}

let renderer: ReactTestRenderer;

beforeEach(async () => {
  await useMediaStore.persist.rehydrate();
  useMediaStore.setState({ assets: [] });
});
afterEach(() => act(() => renderer?.unmount()));

async function render(props: { serverId?: string } = {}) {
  await act(async () => {
    renderer = create(createElement(Gallery, props));
  });
}

test('the empty state names both kinds of media it holds', async () => {
  await render();
  measure(renderer, 353);

  const shown = texts(renderer);
  // It used to say "No images yet" while also holding videos.
  expect(shown).toContain('No media yet');
  expect(shown).toContain('Your saved results will appear here.');
});

test('nothing is drawn until the grid has been measured', async () => {
  useMediaStore.setState({ assets: [asset('a', 'image'), asset('b', 'video')] });
  await render();

  // Previously a hardcoded 353 drew a first frame of wrongly sized tiles that
  // jumped as soon as onLayout arrived.
  expect(tiles(renderer)).toHaveLength(0);

  measure(renderer, 353);
  expect(tiles(renderer)).toHaveLength(2);
});

test('tiles divide the measured width, not a guessed one', async () => {
  useMediaStore.setState({ assets: [asset('a', 'image')] });
  await render();
  measure(renderer, 320);

  // Three columns with two six-point gaps: (320 - 12) / 3.
  expect(tileWidth(renderer)).toBeCloseTo((320 - 12) / 3);
});

test('a wide container uses four columns', async () => {
  useMediaStore.setState({ assets: [asset('a', 'image')] });
  await render();
  measure(renderer, 600);

  expect(tileWidth(renderer)).toBeCloseTo((600 - 18) / 4);
});

test('scoping to a server still shows only that server, and assets outlive nothing else', async () => {
  useMediaStore.setState({
    assets: [asset('a', 'image'), { ...asset('b', 'image'), serverId: 'other-server' }],
  });
  await render({ serverId: 'server-1' });
  measure(renderer, 353);

  expect(tiles(renderer)).toHaveLength(1);
});

test('a long-press starts selecting; then taps toggle instead of opening the viewer', async () => {
  useMediaStore.setState({ assets: [asset('a', 'image'), asset('b', 'video')] });
  await render();
  measure(renderer, 353);
  const tile = (index: number) =>
    renderer.root.findAll((node) => node.props?.selecting !== undefined && node.props?.uri, { deep: false })[index];

  act(() => tile(0).props.onLongPress(tile(0).props.assetId));
  expect(tiles(renderer).map((node) => node.props.accessibilityLabel)).toEqual([
    expect.stringMatching(/^Deselect image, .+Item 1$/),
    expect.stringMatching(/^Select video, .+Item 2$/),
  ]);
  expect(tile(0).props.selected).toBe(true);

  act(() => tile(1).props.onPress(tile(1).props.assetId));
  act(() => tile(0).props.onPress(tile(0).props.assetId));
  expect(tile(0).props.selected).toBe(false);
  expect(tile(1).props.selected).toBe(true);
  expect(renderer.root.find((node) => node.props?.initialIndex !== undefined && node.props?.items).props.visible).toBe(
    false,
  );
});

test('Select in the bar starts selecting with nothing selected, and shows only with media to select', async () => {
  const bar = () => renderer.root.find((node) => node.props?.selection !== undefined && node.props?.actions).props;

  await render();
  measure(renderer, 353);
  expect(bar().idleRightElement).toBeUndefined();
  act(() => renderer.unmount());

  useMediaStore.setState({ assets: [asset('a', 'image'), asset('b', 'video')] });
  await render();
  measure(renderer, 353);
  const select = bar().idleRightElement;
  expect(select.props.children).toBe('Select');

  act(() => select.props.onPress());
  expect(bar().selection).toMatchObject({ active: true, selected: [] });
  expect(tiles(renderer).map((node) => node.props.accessibilityLabel)).toEqual([
    expect.stringMatching(/^Select image, .+Item 1$/),
    expect.stringMatching(/^Select video, .+Item 2$/),
  ]);
});

test.each([
  [320, 3],
  [640, 4],
])('a %i pt grid renders by row, including the top inset', async (width, columns) => {
  useMediaStore.setState({ assets: Array.from({ length: 14 }, (_, i) => asset(String(i), 'image')) });
  await render();
  measure(renderer, width);
  const list = renderer.root.findAll((node) => node.props.testID === 'gallery-grid' && node.props.getItemLayout, {
    deep: false,
  })[0];
  const { getItemLayout, initialNumToRender, maxToRenderPerBatch } = list.props;
  expect(initialNumToRender).toBe(8);
  expect(maxToRenderPerBatch).toBe(4);
  expect(list.props.data[0].items.length).toBe(columns);
  expect(getItemLayout([], 0).offset).toBe(16);
  expect(getItemLayout([], 0).length).toBeCloseTo(DAY_HEIGHT + (tileWidth(renderer) * 5) / 4 + GALLERY_GAP);
  expect(getItemLayout([], 2).offset - getItemLayout([], 1).offset).toBeCloseTo(
    (tileWidth(renderer) * 5) / 4 + GALLERY_GAP,
  );
});

test('Gallery keeps selected items and their spoken positions across filters, then moves only after removal', async () => {
  const items = [asset('a', 'image'), asset('b', 'video'), asset('c', 'image')];
  items.forEach((item) => {
    item.metadata.producedBy = { workflowName: 'Lighthouse' };
  });
  useMediaStore.setState({ assets: items });
  await render();
  measure(renderer, 320);
  const bar = () => renderer.root.find((node) => node.props?.selection !== undefined && node.props?.actions).props;
  const filter = (name: string) =>
    act(() => renderer.root.find((node) => node.props?.label === 'Media type').props.onChange(name));
  const gridItems = () =>
    renderer.root.findAll((node) => node.props?.selecting !== undefined && node.props?.uri, { deep: false });
  expect(bar().subtitle).toBeUndefined();
  const label = tiles(renderer)[2].props.accessibilityLabel;
  expect(label).toMatch(/^Preview image, Lighthouse, .+, Item 3$/);
  act(() => bar().selection.begin(items[1].id));
  filter('Images');
  expect(tiles(renderer)[1].props.accessibilityLabel).toBe(label.replace('Preview', 'Select'));
  act(() => bar().selection.toggleAll());
  expect(bar().selection.selected).toHaveLength(3);
  act(() => bar().actions.run('delete'));
  expect(bar().actions.confirming).toBe(3);
  act(() => bar().actions.closeConfirm());
  filter('Videos');
  expect(gridItems()[0].props.selected).toBe(true);
  act(() => bar().selection.toggleAll());
  expect(new Set(bar().selection.selected)).toEqual(new Set([items[0].id, items[2].id]));
  filter('All');
  act(() => useMediaStore.getState().removeMany([items[0].path]));
  expect(bar().selection.selected).toEqual([items[2].id]);
  expect(gridItems()[0].props.move).toMatchObject({ x: tileWidth(renderer) + GALLERY_GAP, y: 0 });
  expect(gridItems()[1].props.selected).toBe(true);
});

test('two tiles with the same URL open, save and delete the exact item the user touched', async () => {
  const first = asset('first', 'image');
  const second = { ...asset('second', 'image'), path: first.path };
  useMediaStore.setState({ assets: [first, second] });
  await render();
  measure(renderer, 320);
  const controls = () => renderer.root.findAllByType(PressSurface);
  const viewer = () => renderer.root.find((node) => node.props.initialIndex !== undefined && node.props.items).props;
  const bar = () => renderer.root.find((node) => node.props.selection && node.props.actions).props;
  act(() => controls()[1].props.onPress());
  expect(viewer().initialIndex).toBe(1);
  expect(viewer().items[1].assetId).toBe(second.id);
  const covered = () =>
    renderer.root
      .findAll((node) => node.props?.selecting !== undefined && node.props?.uri, { deep: false })
      .map((tile) => tile.props.covered);
  expect(covered()).toEqual([false, false]);
  act(() => viewer().onImagePresented(viewer().items[1]));
  expect(covered()).toEqual([false, true]);
  act(() => viewer().onIndexChange(0));
  expect(covered()).toEqual([false, false]);
  act(() => viewer().onImagePresented(viewer().items[0]));
  expect(covered()).toEqual([true, false]);
  act(viewer().onClose);
  expect(covered()).toEqual([false, false]);
  act(() => controls()[1].props.onLongPress());
  expect(bar().selection.selected).toEqual(['second']);
  expect(tiles(renderer).map((tile) => tile.props.accessibilityState.selected)).toEqual([false, true]);
  jest.mocked(ensureSavePermission).mockResolvedValueOnce(true);
  await act(async () => bar().actions.run('save'));
  expect(saveToLibraryAsync).toHaveBeenCalledWith(second.path);
  act(() => controls()[1].props.onLongPress());
  act(() => bar().actions.run('delete'));
  // A replacement with the same address arrives before confirmation.
  act(() => {
    useMediaStore.setState({ assets: [first, { ...second, id: 'third' }] });
  });
  await act(async () => bar().actions.confirmDelete());
  expect(deleteGeneratedMedia).toHaveBeenCalledWith([second.path], ['second']);
});

test('date headings separate partial rows and restore the same selected works after search and filtering', async () => {
  const items = [asset('bright', 'image'), asset('night', 'image'), asset('sail', 'video'), asset('again', 'image')];
  items.forEach((item, i) => {
    item.metadata.producedBy = { workflowName: i < 2 ? 'Cabin' : 'Harbour' };
    item.metadata.timestamp = i < 2 ? '2026-09-11T10:30:00Z' : '2026-09-10T10:30:00Z';
    item.metadata.originalUrl = 'https://example.test/?token=hidden-term';
    item.metadata.sourceId = JSON.stringify([i === 1 ? 'alpine.png' : 'studio.png', 'private-path', 'output']);
  });
  useMediaStore.setState({ assets: items });
  await render();
  measure(renderer, 320);
  const bar = () => renderer.root.find((node) => node.props?.selection && node.props?.actions).props;
  const rows = () =>
    renderer.root.find((node) => node.props?.testID === 'gallery-grid' && node.props.getItemLayout).props;
  const filter = () => renderer.root.find((node) => node.props?.label === 'Media type').props;
  const search = () => renderer.root.findByType('SearchField' as any).props;
  expect(rows().data.map((row: { items: MediaAsset[] }) => row.items.map((item) => item.id))).toEqual([
    ['bright', 'night'],
    ['sail', 'again'],
  ]);
  expect(rows().getItemLayout([], 1).offset).toBeCloseTo(16 + tileWidth(renderer) * 1.25 + GALLERY_GAP + DAY_HEIGHT);
  act(() => bar().onSearch());
  act(() => search().onChange('cAbin ALPINE'));
  expect(tiles(renderer)).toHaveLength(1);
  expect(tiles(renderer)[0].props.accessibilityLabel).toMatch(/Cabin, .+, Item 2$/);
  act(() => bar().selection.begin('night'));
  act(() => search().onChange('Harbour'));
  act(() => filter().onChange('Videos'));
  act(() => bar().selection.toggleAll());
  expect(new Set(bar().selection.selected)).toEqual(new Set(['night', 'sail']));
  expect(renderer.root.findByProps({ testID: 'gallery-share' }).props.disabled).toBe(true);
  expect(renderer.root.findByProps({ testID: 'gallery-save' }).props.children).toBe('Save 2');
  for (const query of ['hidden-term', 'private-path']) {
    act(() => search().onChange(query));
    expect(rows().data).toHaveLength(0);
    expect(bar().selection.selected).toHaveLength(2);
  }
  act(() => renderer.root.find((n) => n.props.children === 'Show all' && !!n.props.onPress).props.onPress());
  expect(tiles(renderer)).toHaveLength(4);
  expect(tiles(renderer).map((tile) => tile.props.accessibilityState.selected)).toEqual([false, true, true, false]);
});
