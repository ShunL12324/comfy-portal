import 'react-native-gesture-handler/jestSetup';

import React, { createContext } from 'react';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ResultFrame } from '@/features/generation/components/media-preview/result-frame';
import { ResultBadge } from '@/features/generation/components/media-preview/result-overlays';
import { ResultCaption } from '@/features/generation/components/media-preview/result-caption';
import { MediaPreview } from '@/features/generation/components/media-preview';
import { knownAspect, rememberAspect } from '@/features/gallery/components/media-viewer/media-aspect';
import type { RunResults } from '@/features/generation/utils/run-results';

const a = 'file:///art/a.png';
const b = 'file:///art/b.mp4';
const c = 'file:///art/c.png';
const start = { resultsKey: 'first', generatedMedia: [a, b, c], pendingResults: 0 };
const mockStatus = createContext<RunResults>(start);
const mockSave = jest.fn();
const mockShare = jest.fn();
const mockAsk = jest.fn();
const mockDelete = jest.fn();
const mockUpdate = jest.fn();
const mockNative = { setPage: jest.fn(), setPageWithoutAnimation: jest.fn() };
const mockAssets: {
  id?: string;
  path: string;
  kind: string;
  metadata: { outputNode: { id: string; title: string }; promptId?: string; destination?: string };
}[] = [a, b, c].map((path, i) => ({
  path,
  kind: i === 1 ? 'video' : 'image',
  metadata: { outputNode: { id: String(10 + i), title: 'Final' } },
}));
let mockRealViewer = false;
let mockRealActions = false;
let mockReduced = false;
let mockPageEvents: (() => void)[] | undefined;
let mockSubmitting = false;

jest.mock('@/features/gallery/components/media-viewer/share-work', () => ({ ShareWork: 'ShareWork' }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('react-native', () =>
  Object.create(jest.requireActual('react-native'), {
    View: { value: 'View', enumerable: true },
    Modal: { value: 'Modal', enumerable: true },
  }),
);
jest.mock('@/features/generation/components/media-preview/print-strip', () => ({ PrintStrip: 'Pager' }));
jest.mock('expo-image', () => ({ Image: 'Picture' }));
jest.mock('expo-video', () => ({}));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  Row: 'Row',
  Action: 'Action',
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/interaction-motion', () => ({
  ResultReveal: 'Reveal',
  SelectionMotion: 'SelectionMotion',
}));
jest.mock('@/components/common/selectors/bottom-sheet', () => ({ SearchableBottomSheet: 'Outputs' }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/rotating-spinner', () => ({ RotatingSpinner: 'Spinner' }));
jest.mock('@/features/gallery/components/media-viewer/viewer-tool', () => ({ ViewerToolLayer: 'Tool' }));
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: (selector: (state: unknown) => unknown) => selector({ assets: mockAssets }),
}));
jest.mock('@/features/generation/stores/lost-runs-store', () => ({ useLostRun: () => undefined }));
// The handoff test runs the viewer's own paging and actions. The other cases inspect the boundary props.
jest.mock('@/features/gallery/components/media-viewer', () => ({
  MediaViewer: (props: unknown) =>
    jest
      .requireActual('react')
      .createElement(
        mockRealViewer ? jest.requireActual('@/features/gallery/components/media-viewer').MediaViewer : 'Viewer',
        props,
      ),
}));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: 'Close' }));
jest.mock('@/components/ui/design-system/edge-fade', () => ({ EdgeFade: 'Fade' }));
jest.mock('@/components/ui/design-system/glass', () => ({ GlassScope: 'Scope', floatingSurfaces: true }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'Confirm' }));
jest.mock('@/utils/toast', () => ({ AppToast: 'Toast' }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: 'Sheets' }));
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockAsk(...args) },
  usePathname: () => '/workflow/server/run/flow',
}));
jest.mock('expo-sharing', () => ({ isAvailableAsync: async () => false }));
jest.mock('@/services/media-library', () => ({}));
jest.mock('@/features/workflow/services/save-workflow-details', () => ({}));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: (selector: (state: unknown) => unknown) => selector({ servers: [] }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (selector: (state: unknown) => unknown) => selector({ workflow: [], bindings: [] }),
}));
jest.mock('expo-status-bar', () => ({ StatusBar: 'Status' }));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: jest.requireActual('react-native-gesture-handler').Gesture,
  GestureHandlerRootView: 'Root',
  GestureDetector: 'Detector',
  FlatList: 'ViewerList',
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: 'Safe',
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (mockPageEvents) mockPageEvents.push(() => fn(...args));
    else fn(...args);
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {
    // Like Reanimated's _setComponentRef, the host ref stays attached when
    // an already mounted neighbour acquires a different forwarded ref.
    View: ({ ref, ...props }: { ref?: React.Ref<unknown> }) => {
      const React = jest.requireActual<typeof import('react')>('react');
      const forwarded = React.useRef(ref);
      React.useLayoutEffect(() => {
        forwarded.current = ref;
      }, [ref]);
      const attach = React.useCallback((value: unknown) => {
        if (typeof forwarded.current === 'function') forwarded.current(value);
        else if (forwarded.current) forwarded.current.current = value;
      }, []);
      return React.createElement('Animated', { ...props, ref: attach });
    },
    createAnimatedComponent: (component: unknown) => component,
  },
  useEvent: (fn: unknown) => fn,
  useAnimatedReaction: () => {},
  useDerivedValue: (read: () => number) => ({ get: read }),
  useAnimatedStyle: (read: () => object) => ({ ...read(), read }),
  makeMutable: (value: number) => ({
    get: () => value,
    set: (next: number) => {
      value = next;
    },
  }),
  useSharedValue: (initial: number) =>
    jest.requireActual('react').useState(() => {
      let value = initial;
      return {
        get: () => value,
        set: (x: number) => {
          value = x;
        },
      };
    })[0],
}));
jest.mock('@/features/gallery/components/media-viewer/viewer-details', () => ({ ViewerDetailsSheet: 'Details' }));
jest.mock('@/features/gallery/components/media-viewer/viewer-overflow-menu', () => ({ ViewerOverflowMenu: 'Menu' }));
jest.mock('@/features/gallery/components/media-viewer/media-viewer-page', () => ({
  ImagePage: 'ImagePage',
  VideoPage: 'VideoPage',
}));
jest.mock('@/features/gallery/components/media-viewer/use-viewer-motion', () => ({
  useViewerMotion: ({ onClose }: { onClose: () => void }) => ({
    close: onClose,
    closing: false,
    progress: { get: () => 1 },
  }),
}));
jest.mock('@/features/gallery/components/media-tile', () => ({ VideoFrame: 'Video' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: () => null }));
jest.mock('@/features/gallery/components/media-viewer/use-media-viewer-actions', () => ({
  useMediaViewerActions: (context: unknown) =>
    mockRealActions
      ? jest
          .requireActual('@/features/gallery/components/media-viewer/use-media-viewer-actions')
          .useMediaViewerActions(context)
      : { canShare: true, busy: null, save: mockSave, share: mockShare },
}));
jest.mock('@/services/image-storage', () => ({ deleteGeneratedMedia: (...args: unknown[]) => mockDelete(...args) }));
jest.mock('@/features/generation/context/generation-context', () => ({
  useGenerationStatus: () => jest.requireActual('react').useContext(mockStatus),
  useGenerationActions: () => ({ setGeneratedMedia: mockUpdate }),
  useGenerationQueue: () => ({ submitting: mockSubmitting }),
}));

let tree: ReactTestRenderer;
type Measure = (x: number, y: number, width: number, height: number) => void;
let delayed: Measure[] | undefined;
let nativePageOffset = 0;
const node = ({ type, props }: React.ReactElement) => {
  if (type === 'Pager') return mockNative;
  const viewport = (props as { testID?: string }).testID === 'run-results-viewport';
  return {
    scrollToOffset: jest.fn(),
    measureInWindow: (cb: Measure) => {
      if (delayed) delayed.push(cb);
      else cb(16 + (viewport ? 0 : nativePageOffset), 120, 300, 400);
    },
  };
};
const firstDisplay = jest.fn();
const onSelection = jest.fn();
const onViewerChange = jest.fn();
function render(status: RunResults = start, visible = true) {
  const ui = (
    <mockStatus.Provider value={status}>
      <MediaPreview
        serverId="server"
        workflowId="flow"
        visible={visible}
        onFirstDisplay={firstDisplay}
        onSelectionChange={onSelection}
        onViewerChange={onViewerChange}
      />
    </mockStatus.Provider>
  );
  act(() => {
    if (tree) tree.update(ui);
    else tree = create(ui, { createNodeMock: node });
  });
}
const id = (testID: string) => tree.root.findByProps({ testID }).props;
const props = (name: string) => tree.root.findByType(name as any).props;
const tap = (name: string) =>
  act(() => {
    id(name).onPress();
  });
const scrollToPage = (value: number) =>
  act(() => {
    const pager = props('Pager');
    const fn = () => pager.onPage(pager.resultsKey, Math.round(value), Number.isInteger(value));
    if (mockPageEvents) mockPageEvents.push(fn);
    else fn();
  });
const beginDrag = () => act(() => props('Pager').onDrag(props('Pager').resultsKey));
const selected = scrollToPage;

beforeEach(() => {
  nativePageOffset = 0;
  mockPageEvents = undefined;
  mockAssets.splice(3);
  mockRealViewer = false;
  mockRealActions = false;
  mockReduced = false;
  mockSubmitting = false;
  delayed = undefined;
  jest.clearAllMocks();
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined!;
});

test('the same page shell shows submitting, waiting, saving and then each file by its own URI', () => {
  mockSubmitting = true;
  render({ resultsKey: '', generatedMedia: [], pendingResults: 0 });
  const first = tree.root.findByType('Reveal' as any);
  expect(first.props.resultKey).toBeNull();
  expect(tree.root.findByProps({ children: 'Submitting' })).toBeTruthy();
  mockSubmitting = false;
  render({ resultsKey: 'first', generatedMedia: [], pendingResults: 2 });
  expect(tree.root.findAllByType('Reveal' as any)[0]).toBe(first);
  expect(first.props.resultKey).toBeNull();
  expect(first.findByType('Spinner' as any).props.accessibilityLabel).toBe('Saving result 1 of 2');
  expect(tree.root.findByProps({ children: 'Result 1 of 2' })).toBeTruthy();
  expect(tree.root.findAllByType('Copy' as any).some((line) => String(line.props.children).includes('Saving'))).toBe(
    false,
  );
  render({ resultsKey: 'first', generatedMedia: [a], pendingResults: 1 });
  expect(first.props.resultKey).toBe(a);
  expect(tree.root.findAllByType('Reveal' as any)[1].props.resultKey).toBeNull();
  render({ resultsKey: 'first', generatedMedia: [a, b], pendingResults: 0 });
  expect(tree.root.findAllByType('Reveal' as any).map((p) => p.props.resultKey)).toEqual([a, b]);
  mockSubmitting = true;
  render({ resultsKey: 'first', generatedMedia: [a, b], pendingResults: 0 });
  expect(tree.root.findByProps({ children: 'Submitting' })).toBeTruthy();
  expect(first.props.resultKey).toBe(a);
});

test('choose an output by its node, save or share that file, return to it after edits, and reset for a new run', async () => {
  render();
  tap('run-choose-output');
  expect(props('Outputs').isVisible).toBe(true);
  expect(props('Outputs').options.map((o: { label: string }) => o.label)).toEqual([
    'Final · #10 · 1 of 3',
    'Final · #11 · 2 of 3',
    'Final · #12 · 3 of 3',
  ]);
  act(() => props('Outputs').onSelect('1'));
  expect(mockNative.setPage).toHaveBeenCalledWith(1);
  selected(1);
  expect(props('Video').uri).toBe(b);
  await act(async () => {
    id('run-save-result').onPress();
    id('run-save-result').onPress();
  });
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave).toHaveBeenCalledWith({ uri: b, kind: 'video' });
  await act(async () => {
    id('run-share-result').onPress();
  });
  expect(mockShare).toHaveBeenCalledWith({ uri: b, kind: 'video' });
  render(start, false);
  expect(tree.root.findAllByType('Pager' as any)).toHaveLength(0);
  render();
  expect(props('Pager').initialPage).toBe(1);
  render({ ...start, resultsKey: 'second' });
  expect(mockNative.setPageWithoutAnimation).toHaveBeenCalledWith(0);
  expect(props('Outputs').value).toBe('0');
});

test('a viewer flip snaps the background to the current photo and rejects measurements completed after reuse', async () => {
  rememberAspect(a, 600, 300);
  rememberAspect(c, 300, 600);
  render();
  tap('run-result-0');
  const origin = props('Viewer').getOriginRect;
  await expect(origin({ uri: a, kind: 'image' })).resolves.toEqual({ x: 16, y: 245, width: 300, height: 150 });
  delayed = [];
  const old = origin({ uri: a, kind: 'image' });
  act(() => props('Viewer').onIndexChange(2));
  expect(mockNative.setPageWithoutAnimation).toHaveBeenCalledWith(2);
  delayed.forEach((cb) => cb(16, 120, 300, 400));
  delayed = undefined;
  await expect(old).resolves.toBeUndefined();
  await expect(origin({ uri: a, kind: 'image' })).resolves.toBeUndefined();
  await expect(origin({ uri: c, kind: 'image' })).resolves.toEqual({ x: 66, y: 120, width: 200, height: 400 });
  act(() => props('Viewer').onClose());
  expect(props('Outputs').value).toBe('2');
});

test('an open viewer keeps its own run when a new job arrives, and finishing a delete cannot erase the new result', async () => {
  render();
  tap('run-result-0');
  let finish!: () => void;
  mockDelete.mockReturnValueOnce(
    new Promise<void>((r) => {
      finish = r;
    }),
  );
  const pending = props('Viewer').onDelete({ uri: a, kind: 'image' });
  render({ resultsKey: 'second', generatedMedia: ['file:///new.png'], pendingResults: 0 });
  expect(props('Viewer').items.map((item: { uri: string }) => item.uri)).toEqual([a, b, c]);
  expect(props('Viewer').getOriginRect).toBeUndefined();
  await act(async () => {
    finish();
    await pending;
  });
  expect(mockDelete).toHaveBeenCalledWith([a]);
  const update = mockUpdate.mock.calls[0][0];
  const second = { resultsKey: 'second', generatedMedia: [a] };
  expect(update(second)).toBe(second);
  expect(update(start).generatedMedia).toEqual([b, c]);
});

test('quickly reversing a jump ignores its stale end, and Reduce Motion interrupts another jump', () => {
  render();
  act(() => props('Outputs').onSelect('2'));
  act(() => props('Outputs').onSelect('0'));
  expect(mockNative.setPage.mock.calls).toEqual([[2], [0]]);
  selected(2);
  expect(props('Outputs').value).toBe('0');
  selected(0);
  act(() => props('Outputs').onSelect('1'));
  mockReduced = true;
  render({ ...start });
  expect(mockNative.setPageWithoutAnimation).toHaveBeenCalledWith(1);
  beginDrag();
  selected(2);
  expect(props('Outputs').value).toBe('2');
});

test.each(['outputs', 'viewer'])('a delayed %s selection for an old run cannot reset the current page', (source) => {
  render();
  tap('run-choose-output');
  const oldChoice = props('Outputs').onSelect;
  act(() => props('Outputs').onClose());
  tap('run-result-0');
  const oldViewer = props('Viewer').onIndexChange;
  act(() => props('Viewer').onClose());
  render({ resultsKey: 'second', generatedMedia: [c, b], pendingResults: 0 });
  act(() => props('Outputs').onSelect('1'));
  selected(1);
  expect(props('Outputs').value).toBe('1');
  act(() => {
    if (source === 'outputs') oldChoice('2');
    else oldViewer(2);
  });
  expect(props('Outputs').value).toBe('1');
  expect(props('Video').uri).toBe(b);
});

test('a newly saved second output stays open and actionable after the next job takes over', () => {
  mockRealViewer = true;
  render({ resultsKey: 'first', generatedMedia: [a], pendingResults: 1 });
  tap('run-result-0');
  act(() => id('viewer-stage').onLayout({ nativeEvent: { layout: { width: 390, height: 730 } } }));
  render({ resultsKey: 'first', generatedMedia: [a, b], pendingResults: 0 });
  act(() =>
    props('ViewerList').onMomentumScrollEnd({
      nativeEvent: { contentOffset: { x: 390 }, layoutMeasurement: { width: 390 } },
    }),
  );
  expect(props('ViewerList').initialScrollIndex).toBe(1);
  render({ resultsKey: 'second', generatedMedia: [c], pendingResults: 0 });
  const inside = tree.root.findByProps({ testID: 'viewer-stage' });
  const press = (label: string) => act(() => inside.findByProps({ label }).props.onPress());
  press('Save to Photos');
  press('Share');
  expect(mockSave).toHaveBeenCalledWith({ uri: b, kind: 'video' });
  expect(mockShare).toHaveBeenCalledWith({ uri: b, kind: 'video' });
  expect(props('ViewerList').data.map((item: { uri: string }) => item.uri)).toEqual([a, b]);
  expect(props('ViewerList').initialScrollIndex).toBe(1);
  tap('viewer-close');
  expect(tree.root.findAllByProps({ testID: 'viewer-stage' })).toHaveLength(0);
  expect(id('run-result-0').accessibilityLabel).toContain('#12');
  expect(tree.root.findByType('Reveal' as any).props.resultKey).toBe(c);
});

const shared = 'https://studio.invalid/view?filename=same.png';
function sameUrlRuns(path = shared) {
  const items = ['old', 'new', 'extra'].map((id, i) => ({
    id,
    path,
    kind: 'image',
    metadata: {
      promptId: 'same',
      destination: i ? 'changed' : undefined,
      outputNode: { id: String(i + 5), title: id },
    },
  }));
  mockAssets.push(...items);
  const old = { resultsKey: 'same', generatedMedia: [path], assetIds: ['old'], pendingResults: 0 };
  const next = {
    resultsKey: JSON.stringify(['changed', 'same']),
    generatedMedia: [path, path],
    assetIds: ['new', 'extra'],
    pendingResults: 0,
  };
  return { old, next };
}

test('History opens the selected IDs even with duplicate URLs, and a viewer flip saves and shares the chosen record', async () => {
  const { next } = sameUrlRuns();
  render(next);
  expect(props('Outputs').options.map((o: { label: string }) => o.label)).toEqual([
    'new · #6 · 1 of 2',
    'extra · #7 · 2 of 2',
  ]);
  tap('run-result-0');
  expect(props('Viewer').items.map((entry: { assetId: string }) => entry.assetId)).toEqual(['new', 'extra']);
  act(() => props('Viewer').onIndexChange(1));
  act(() => props('Viewer').onClose());
  await act(async () => id('run-save-result').onPress());
  await act(async () => id('run-share-result').onPress());
  expect(mockSave).toHaveBeenCalledWith({ uri: shared, assetId: 'extra', kind: 'image' });
  expect(mockShare).toHaveBeenCalledWith({ uri: shared, assetId: 'extra', kind: 'image' });
});

test('the actual viewer opens Details for #7, deletes #6 by ID and keeps #7 and the old job’s #5', async () => {
  mockRealViewer = true;
  mockRealActions = true;
  const { old, next } = sameUrlRuns();
  render(next);
  tap('run-result-0');
  act(() => id('viewer-stage').onLayout({ nativeEvent: { layout: { width: 390, height: 700 } } }));
  const swipe = (index: number) =>
    act(() =>
      props('ViewerList').onMomentumScrollEnd({
        nativeEvent: { contentOffset: { x: 390 * index }, layoutMeasurement: { width: 390 } },
      }),
    );
  swipe(1);
  act(() => props('Menu').onSelect('details'));
  expect(props('Details').open).toBe(true);
  expect(props('Details').source.asset).toMatchObject({ id: 'extra', metadata: { outputNode: { id: '7' } } });
  act(() => props('Details').onClose());
  act(() => id('viewer-close').onPress());
  expect(props('Outputs').value).toBe('1');
  expect(tree.root.findByType(ResultCaption).props.item).toMatchObject({ assetId: 'extra', uri: shared });
  expect(id('run-choose-output').accessibilityLabel).toContain('extra · #7 · 2 of 2');
  tap('run-result-1');
  act(() => id('viewer-stage').onLayout({ nativeEvent: { layout: { width: 390, height: 700 } } }));
  expect(props('ViewerList').initialScrollIndex).toBe(1);
  swipe(0);
  act(() => props('Menu').onSelect('delete'));
  expect(props('Confirm').isOpen).toBe(true);
  await act(async () => props('Confirm').onConfirm());
  expect(mockDelete).toHaveBeenCalledWith([shared], ['new']);
  const update = mockUpdate.mock.calls[0][0];
  expect(update(old)).toBe(old);
  const after = update(next);
  expect(after).toMatchObject({ generatedMedia: [shared], assetIds: ['extra'] });
  mockAssets.splice(
    mockAssets.findIndex((asset) => asset.id === 'new'),
    1,
  );
  // GenerationProvider merges this selection patch into the full status, including pendingResults.
  render({ ...next, ...after });
  act(() => props('Menu').onSelect('details'));
  expect(props('Details').source.asset.id).toBe('extra');
  act(() => props('Details').onClose());
  act(() => id('viewer-close').onPress());
  render(old);
  expect(id('run-result-0').accessibilityLabel).toContain('old · #5');
});

test('retries use the original ID after the item disappears, and late completion leaves another run untouched', async () => {
  const { old, next } = sameUrlRuns();
  render(old);
  tap('run-result-0');
  const previous = props('Viewer');
  mockDelete.mockRejectedValueOnce(new Error('offline'));
  await expect(previous.onDelete(previous.items[0])).rejects.toThrow('offline');
  expect(mockUpdate).not.toHaveBeenCalled();
  mockAssets.splice(3, 1);
  render(next);
  await act(async () => props('Viewer').onDelete(previous.items[0]));
  expect(mockDelete.mock.calls).toEqual([
    [[shared], ['old']],
    [[shared], ['old']],
  ]);
  const update = mockUpdate.mock.calls[0][0];
  expect(update(next)).toBe(next);
  expect(update(old).generatedMedia).toEqual([]);
});

test('an ambiguous URL without an ID prompts a choice without opening or deleting either record', () => {
  const { next } = sameUrlRuns();
  render({ ...next, assetIds: undefined, generatedMedia: [shared] });
  expect(props('Notice').title).toMatch(/History/);
  for (const testID of ['run-result-0', 'run-save-result', 'run-share-result'])
    expect(tree.root.findAllByProps({ testID })).toHaveLength(0);
  expect(mockDelete).not.toHaveBeenCalled();
});

test('a delayed measurement for #6 is invalid as soon as #7 is selected at the same URL', async () => {
  const { next } = sameUrlRuns();
  rememberAspect(shared, 300, 600, 'new');
  rememberAspect(shared, 300, 600, 'extra');
  render(next);
  tap('run-result-0');
  const { getOriginRect, items, onIndexChange } = props('Viewer');
  delayed = [];
  const reading = getOriginRect(items[0]);
  act(() => onIndexChange(1));
  delayed.forEach((cb) => cb(16, 120, 300, 400));
  delayed = undefined;
  await expect(reading).resolves.toBeUndefined();
  await expect(getOriginRect(items[0])).resolves.toBeUndefined();
  await expect(getOriginRect(items[1])).resolves.toEqual({ x: 66, y: 120, width: 200, height: 400 });
});

test('the preloaded second print owns the frame for opening, return and another turn without remounting', async () => {
  const { next } = sameUrlRuns();
  rememberAspect(shared, 600, 300, 'new');
  rememberAspect(shared, 300, 400, 'extra');
  render(next);
  const neighbour = tree.root.findByProps({ testID: 'run-frame-1' });
  selected(1);
  expect(tree.root.findByProps({ testID: 'run-frame-1' })).toBe(neighbour);
  tap('run-result-1');
  const { getOriginRect, items, onIndexChange } = props('Viewer');
  const portrait = { x: 16, y: 120, width: 300, height: 400 };
  await expect(getOriginRect(items[1])).resolves.toEqual(portrait);
  await expect(getOriginRect(items[0])).resolves.toBeUndefined();
  act(() => onIndexChange(0));
  await expect(getOriginRect(items[0])).resolves.toEqual({ x: 16, y: 245, width: 300, height: 150 });
  act(() => onIndexChange(1));
  await expect(getOriginRect(items[1])).resolves.toEqual(portrait);
});

test.each(['round trip', 'new run'])(
  'rejects a stale measurement for the same selected photo after a %s',
  async (change) => {
    const { next } = sameUrlRuns();
    rememberAspect(shared, 300, 400, 'extra');
    render(next);
    selected(1);
    tap('run-result-1');
    const { getOriginRect, items, onIndexChange } = props('Viewer');
    delayed = [];
    const pending = getOriginRect(items[1]);
    expect(delayed).toHaveLength(1);
    if (change === 'round trip') {
      act(() => onIndexChange(0));
      act(() => onIndexChange(1));
    } else {
      render({ ...next, resultsKey: 'another' });
    }
    delayed[0](16, 120, 300, 400);
    await expect(pending).resolves.toBeUndefined();
  },
);

test('page two uses the fixed viewport when the native page is measured one page to its right', async () => {
  const { next } = sameUrlRuns();
  rememberAspect(shared, 300, 600, 'new');
  rememberAspect(shared, 300, 600, 'extra');
  nativePageOffset = 300;
  render(next);
  selected(1);
  tap('run-result-1');
  const viewer = props('Viewer');
  expect(viewer.initialIndex).toBe(1);
  await expect(viewer.getOriginRect(viewer.items[0])).resolves.toBeUndefined();
  await expect(viewer.getOriginRect(viewer.items[1])).resolves.toEqual({ x: 66, y: 120, width: 200, height: 400 });
  // #6 finishes after #7 even though both stills use the same URL.
  act(() => {
    tree.root
      .findByProps({ testID: 'run-result-1' })
      .findByProps({ recyclingKey: 'extra' })
      .props.onLoad({ source: { width: 300, height: 600 } });
    tree.root
      .findByProps({ testID: 'run-result-0' })
      .findByProps({ recyclingKey: 'new' })
      .props.onLoad({ source: { width: 600, height: 300 } });
  });
  await expect(viewer.getOriginRect(viewer.items[1])).resolves.toEqual({ x: 66, y: 120, width: 200, height: 400 });
  expect(viewer.originFit).toBe('contain');
  act(() => viewer.onClose());
  expect(props('Outputs').value).toBe('1');
});

test('only cover the presented image for this viewer, restore it on close and leave a new run visible', () => {
  const { next, old } = sameUrlRuns();
  const covered = () =>
    tree.root
      .findAllByType(ResultFrame)
      .filter((frame) => id('run-frame-' + frame.props.index).style[1].read().opacity === 0)
      .map((frame) => frame.props.item.assetId);
  render(next);
  expect(badges()).toHaveLength(1);
  tap('run-result-0');
  const first = props('Viewer');
  expect(covered()).toEqual([]);
  expect(badges()).toHaveLength(0);
  act(() => first.resultPresence.set(0.05));
  expect(covered()).toEqual(['new']);
  expect(badges()).toHaveLength(0);
  // While the opaque viewer owns the frame, a page change immediately
  // reserves only the settled page, without waiting for a second load.
  act(() => first.onIndexChange(1));
  expect(covered()).toEqual(['extra']);
  act(() => first.resultPresence.set(0));
  expect(covered()).toEqual([]);
  const close = props('Viewer');
  act(() => close.onClose());
  expect(covered()).toEqual([]);
  expect(badges()).toHaveLength(1);
  expect(tree.root.findByProps({ children: '2 of 2' })).toBeTruthy();
  tap('run-result-1');
  act(() => close.resultPresence.set(1));
  expect(covered()).toEqual([]);
  const reopened = props('Viewer');
  act(() => reopened.resultPresence.set(1));
  expect(covered()).toEqual(['extra']);
  render(old);
  expect(covered()).toEqual([]);
  expect(badges()).toHaveLength(1);
  expect(props('Viewer').getOriginRect).toBeUndefined();
  expect(props('Viewer').onImagePresented).toBeUndefined();
});

test('a delayed landscape tile and an unindexed image cannot supply a portrait result at the same URL', async () => {
  const { MediaTile } = jest.requireActual<typeof import('@/features/gallery/components/media-tile')>(
    '@/features/gallery/components/media-tile',
  );
  const path = 'https://studio.invalid/view?filename=shared-grid.png';
  const { next } = sameUrlRuns(path);
  const tile = (assetId: string) => (
    <MediaTile
      uri={path}
      kind="image"
      assetId={assetId}
      selected={false}
      selecting={false}
      onPress={jest.fn()}
      onLongPress={jest.fn()}
    />
  );
  let grid!: ReactTestRenderer;
  act(() => {
    grid = create(tile('new'));
  });
  try {
    const loadA = grid.root.findByType('Picture' as any).props.onLoad;
    act(() => grid.update(tile('extra')));
    const loadB = grid.root.findByType('Picture' as any).props.onLoad;
    render(next);
    selected(1);
    tap('run-result-1');
    const { getOriginRect, items } = props('Viewer');
    rememberAspect(path, 400, 400);
    act(() => loadA({ source: { width: 600, height: 300 } }));
    await expect(getOriginRect(items[1])).resolves.toBeUndefined();
    expect(knownAspect(path)).toBe(1);
    expect(knownAspect(path, 'new')).toBe(2);
    expect(knownAspect(path, 'extra')).toBeUndefined();
    act(() => {
      loadB({ source: { width: 300, height: 600 } });
      loadA({ source: { width: 600, height: 300 } });
    });
    await expect(getOriginRect(items[1])).resolves.toEqual({ x: 66, y: 120, width: 200, height: 400 });
    expect(knownAspect(path, 'extra')).toBe(0.5);
    expect(knownAspect(path, 'new')).toBe(2);
    expect(knownAspect(path + '&v=2', 'extra')).toBeUndefined();
    expect(knownAspect(path)).toBe(1);
  } finally {
    act(() => grid.unmount());
  }
});

const badges = () => tree.root.findAllByType(ResultBadge);

test.each([false, true])('the whole counter stays hidden until iOS dismisses, reduced motion %s', (reduced) => {
  mockReduced = reduced;
  mockRealViewer = true;
  const { next } = sameUrlRuns();
  render(next);
  selected(1);
  tap('run-result-1');
  const modal = tree.root.findByType('Modal' as any);
  act(() => modal.props.onShow?.());
  tap('viewer-close');
  // The image and the live pager return straight away. Native dismissal
  // can finish later, with the last viewer frame still above the results.
  expect(tree.root.findAllByProps({ testID: 'viewer-stage' })).toHaveLength(0);
  expect(badges()).toHaveLength(0);
  expect(tree.root.findByType('Modal' as any)).toBe(modal);
  expect(modal.props.visible).toBe(false);
  act(() => modal.props.onDismiss());
  expect(tree.root.findAllByType('Modal' as any)).toHaveLength(0);
  expect(badges()).toHaveLength(1);
  expect(tree.root.findByProps({ children: '2 of 2' })).toBeTruthy();
});

test.each([0, 1])('a late iOS dismissal cannot restore the badge after reopening page %i at the same URL', (page) => {
  const { next } = sameUrlRuns();
  render(next);
  tap('run-result-0');
  const first = props('Viewer');
  act(() => first.onShow?.());
  act(() => first.resultPresence.set(0.05));
  act(() => props('Viewer').onClose());
  expect(badges()).toHaveLength(0);
  expect(tree.root.findAllByType(ResultFrame).every((frame) => !frame.props.viewer)).toBe(true);
  selected(page);
  tap('run-result-' + page);
  const second = props('Viewer');
  act(() => second.onShow());
  act(() => second.resultPresence.set(1));
  act(() => {
    first.onDismiss();
    first.onClose();
    first.resultPresence.set(0.05);
  });
  expect(props('Viewer').visible).toBe(true);
  expect(badges()).toHaveLength(0);
  act(() => props('Viewer').onClose());
  act(() => first.onDismiss());
  expect(badges()).toHaveLength(0);
  act(() => second.onDismiss());
  expect(badges()).toHaveLength(1);
  expect(badges()[0].props.index).toBe(page);
});

test('back before native show restores immediately and stale show, display and dismiss cannot affect another task', () => {
  const { next, old } = sameUrlRuns();
  render(next);
  tap('run-result-0');
  const first = props('Viewer');
  expect(badges()).toHaveLength(0);
  act(() => first.onClose());
  expect(badges()).toHaveLength(1);
  expect(tree.root.findAllByType('Viewer' as any)).toHaveLength(0);
  tap('run-result-0');
  const second = props('Viewer');
  act(() => second.onShow());
  act(() => first.onShow());
  act(() => second.onClose());
  expect(badges()).toHaveLength(0);
  render(old);
  expect(badges()).toHaveLength(1);
  act(() => {
    first.resultPresence.set(0.05);
    first.onDismiss();
    second.onDismiss();
  });
  expect(badges()).toHaveLength(1);
  expect(badges()[0].props.total).toBe(1);
});

test('deleting the final result closes the actual viewer and leaves the next task with a badge', async () => {
  mockRealViewer = true;
  const one = { resultsKey: 'last', generatedMedia: [a], pendingResults: 0 };
  render(one);
  tap('run-result-0');
  const last = props('Modal');
  act(() => last.onShow());
  act(() => props('Menu').onSelect('delete'));
  await act(async () => props('Confirm').onConfirm());
  expect(mockDelete).toHaveBeenCalledWith([a]);
  const empty = mockUpdate.mock.calls[0][0](one);
  render({ ...one, ...empty });
  expect(tree.root.findAllByProps({ testID: 'viewer-stage' })).toHaveLength(0);
  expect(props('Modal').visible).toBe(false);
  act(() => last.onDismiss());
  expect(tree.root.findAllByType('Modal' as any)).toHaveLength(0);
  expect(badges()).toHaveLength(0);
  render(start);
  expect(badges()[0].props.total).toBe(3);
});

test.each(['android', 'web'] as const)('%s does not rely on an iOS dismissal', (os) => {
  const platform = jest.replaceProperty(Platform, 'OS', os);
  try {
    render();
    tap('run-result-0');
    const viewer = props('Viewer');
    act(() => viewer.onShow?.());
    expect(badges()).toHaveLength(0);
    act(() => viewer.onClose());
    expect(badges()).toHaveLength(1);
    expect(tree.root.findAllByType('Viewer' as any)).toHaveLength(0);
  } finally {
    platform.restore();
  }
});

function cabin() {
  const { next } = sameUrlRuns();
  for (const row of mockAssets.slice(-2)) row.metadata.outputNode = { id: '7', title: 'Save' };
  return { both: next, first: { ...next, assetIds: ['new'], generatedMedia: [shared] } };
}

test.each(['arrival', 'download retry'])(
  'the first button survives %s and both counts change before any navigation',
  (how) => {
    const { first, both } = cabin();
    render(first);
    const proof = tree.root.findByProps({ testID: 'run-dot-0' });
    expect(proof.props.accessibilityLabel).toBe('Show Save · #7 · 1 of 1');
    const displayFirst = tree.root.findAllByType(ResultFrame)[0].props.onDisplay;
    act(() => displayFirst());
    expect(firstDisplay.mock.calls).toEqual([[first.resultsKey]]);
    if (how === 'download retry') {
      render({ ...first, pendingResults: 1 });
      expect(tree.root.findAllByProps({ testID: 'run-dot-1' })).toHaveLength(0);
      expect(id('run-pending-1').accessibilityLabel).toContain('Saving');
      render(first);
      tap('run-dot-0');
    }
    render(both);
    expect(tree.root.findByProps({ testID: 'run-dot-0' })).toBe(proof);
    expect(id('run-dot-0').accessibilityLabel).toBe('Show Save · #7 · 1 of 2');
    expect(id('run-dot-1').accessibilityLabel).toBe('Show Save · #7 · 2 of 2');
    expect(id('run-dot-0').accessibilityState.selected).toBe(true);
    expect(id('run-dot-1').accessibilityState.selected).toBe(false);
    expect(onSelection).toHaveBeenLastCalledWith('new');
    act(() => tree.root.findAllByType(ResultFrame)[1].props.onDisplay());
    if (how === 'arrival') {
      expect(mockNative.setPage).toHaveBeenCalledWith(1);
      // A requested native move can still be interrupted. Do not get ahead of the photo.
      expect(onSelection).toHaveBeenLastCalledWith('new');
      expect(id('run-dot-0').accessibilityState.selected).toBe(true);
      selected(1);
      expect(onSelection).toHaveBeenLastCalledWith('extra');
    } else {
      expect(mockNative.setPage).not.toHaveBeenCalled();
      expect(onSelection).toHaveBeenLastCalledWith('new');
    }
    act(() => displayFirst());
    expect(firstDisplay).toHaveBeenCalledTimes(1);
  },
);

test('do not reopen the shutter on a repeated display, a hidden result, a stale frame or a return to edits', () => {
  const { first, both } = cabin();
  render(first);
  const old = tree.root.findByType(ResultFrame).props.onDisplay;
  render(first, false);
  act(() => old());
  expect(firstDisplay).not.toHaveBeenCalled();
  render(first);
  act(() => tree.root.findByType(ResultFrame).props.onDisplay());
  render(first, false);
  render(first);
  act(() => tree.root.findByType(ResultFrame).props.onDisplay());
  render({ ...both, resultsKey: 'replacement' });
  act(() => old());
  expect(firstDisplay.mock.calls).toEqual([[first.resultsKey]]);
});

test('leave the selected photo alone when another output arrives during a drag', () => {
  const { first, both } = cabin();
  render(first);
  act(() => tree.root.findByType(ResultFrame).props.onDisplay());
  beginDrag();
  render(both);
  act(() => tree.root.findAllByType(ResultFrame)[1].props.onDisplay());
  expect(mockNative.setPage).not.toHaveBeenCalled();
  expect(onSelection).toHaveBeenLastCalledWith('new');
});

test('the underlying reuse slot stays reserved while the native modal still covers Results', () => {
  const { both } = cabin();
  render(both);
  tap('run-result-0');
  const viewer = props('Viewer');
  act(() => viewer.onShow());
  act(() => viewer.onIndexChange(1));
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  act(() => viewer.onClose());
  expect(onViewerChange.mock.calls).toEqual([[viewer.resultPresence]]);
  act(() => viewer.onDismiss());
  expect(onViewerChange.mock.calls).toEqual([[viewer.resultPresence], [undefined]]);
  expect(id('run-dot-1').accessibilityState.selected).toBe(true);
});

test('compare starts with complete photos and only offers a user-controlled wipe for matching proportions', () => {
  const { both } = cabin();
  render(both);
  tap('run-compare');
  const layout = { width: 330, height: 500 };
  act(() => id('compare-area').onLayout({ nativeEvent: { layout } }));
  const area = () => tree.root.findByProps({ testID: 'compare-area' });
  const photos = () => area().findAllByType('Picture' as any);
  expect(photos().map((n) => n.props.recyclingKey)).toEqual(['new', 'extra']);
  // Each fill button must own half the width. Two 100%-width buttons in
  // a single row put the second action beyond the edge of the screen.
  const halves = ['compare-use-left', 'compare-use-right'].map(
    (testID) => tree.root.findAllByProps({ testID }, { deep: false })[0].parent!,
  );
  expect(halves[0]).not.toBe(halves[1]);
  expect(halves[0].parent).toBe(halves[1].parent);
  halves.forEach((half) => expect(half.props.style.flex).toBe(1));
  expect(tree.root.findAllByProps({ testID: 'compare-wipe' })).toHaveLength(0);
  act(() => {
    photos()[0].props.onLoad({ source: { width: 640, height: 800 } });
    photos()[1].props.onLoad({ source: { width: 1200, height: 800 } });
  });
  expect(tree.root.findAllByProps({ testID: 'compare-toggle' })).toHaveLength(0);
  tap('compare-preview-right');
  expect(props('Viewer').items.map((item: { assetId: string }) => item.assetId)).toEqual(['extra']);
  act(() => props('Viewer').onClose());
  expect(id('compare-use-right').accessibilityLabel).toMatch(/^Use right/);
  act(() => photos()[1].props.onLoad({ source: { width: 320, height: 400 } }));
  tap('compare-toggle');
  const wipe = () => id('compare-wipe');
  const gesture = () => area().findByType('Detector' as any).props.gesture.handlers;
  expect(wipe().style.width).toBe(330);
  expect(wipe().style.height).toBeCloseTo(412.5);
  const drag = (fraction: number) => {
    act(() => {
      gesture().onStart({ x: 20 });
      gesture().onUpdate({ x: layout.width * fraction });
      gesture().onFinalize();
    });
    return wipe().accessibilityValue.now;
  };
  expect(drag(0.83)).toBe(83);
  expect(drag(0.4)).toBe(40);
  expect(drag(-0.3)).toBe(0);
  expect(drag(1.35)).toBe(100);
  expect(drag(0.64)).toBe(64);
  act(() => wipe().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  expect(wipe().accessibilityValue.now).toBe(69);
  const held = id('compare-use-right');
  act(() => held.onPressIn());
  tap('compare-swap');
  act(() => id('compare-use-right').onPress());
  expect(id('compare-swap')).toBeDefined();
  expect(wipe().accessibilityValue.now).toBe(31);
  expect(photos().map((n) => n.props.recyclingKey)).toEqual(['new', 'extra']);
  tap('compare-use-left');
  expect(onSelection).toHaveBeenLastCalledWith('new');
  selected(1);
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  expect(tree.root.findAllByProps({ testID: 'compare-area' })).toHaveLength(0);
});

test('a lost comparison offers a way back without selecting another copy at the same URL', () => {
  const { both, first } = cabin();
  render(both);
  tap('run-compare');
  expect(id('compare-area')).toBeDefined();
  render(first);
  expect(tree.root.findAllByProps({ testID: 'compare-area' })).toHaveLength(0);
  expect(id('compare-unavailable')).toBeDefined();
  tap('compare-return');
  expect(onSelection).toHaveBeenLastCalledWith('new');
  expect(mockNative.setPage).not.toHaveBeenCalled();
});

test('an interrupted two-photo turn keeps the original actions, then reducing motion lands the next request once', () => {
  const { both } = cabin();
  render(both);
  tap('run-dot-1');
  expect(id('run-dot-0').accessibilityState.selected).toBe(true);
  expect(onSelection).toHaveBeenLastCalledWith('new');
  tap('run-dot-0');
  selected(1);
  expect(id('run-dot-0').accessibilityState.selected).toBe(true);
  expect(onSelection).toHaveBeenLastCalledWith('new');
  selected(0);
  tap('run-dot-1');
  mockReduced = true;
  render({ ...both });
  expect(mockNative.setPageWithoutAnimation).toHaveBeenLastCalledWith(1);
  expect(id('run-dot-1').accessibilityState.selected).toBe(true);
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  selected(1);
  expect(onSelection.mock.calls.filter(([id]) => id === 'extra')).toHaveLength(1);
});

const heldOffset = 0.6247;
test('the native viewer points to the larger print while held, then gives the landed work to Ask and Reuse', async () => {
  mockRealActions = true;
  mockRealViewer = true;
  const { both } = cabin();
  render(both);
  tap('run-result-0');
  act(() => id('viewer-stage').onLayout({ nativeEvent: { layout: { width: 393, height: 852 } } }));
  const move = (p: number, event = 'onScroll') =>
    act(() =>
      props('ViewerList')[event]?.({
        nativeEvent: { contentOffset: { x: p * 393 }, layoutMeasurement: { width: 393 } },
      }),
    );
  const read = () => ({
    page: tree.root.findByProps({ accessibilityLabel: 'Media position' }).props.accessibilityValue.now,
    asset: tree.root.findByProps({ testID: 'viewer-stage' }).findByType('Details' as any).props.source.asset.id,
  });
  expect(read()).toEqual({ page: 1, asset: 'new' });
  move(0, 'onScrollBeginDrag');
  move(0.38);
  expect(read()).toEqual({ page: 1, asset: 'new' });
  move(heldOffset);
  expect(read()).toEqual({ page: 2, asset: 'extra' });
  expect(props('ViewerList').scrollEnabled).toBe(true);
  expect(mockNative.setPageWithoutAnimation).not.toHaveBeenCalled();
  move(0.37);
  expect(read()).toEqual({ page: 1, asset: 'new' });
  move(0, 'onMomentumScrollEnd');
  expect(onSelection).toHaveBeenLastCalledWith('new');
  move(0, 'onScrollBeginDrag');
  move(heldOffset);
  move(heldOffset, 'onScrollEndDrag');
  move(0.84);
  move(1, 'onMomentumScrollEnd');
  expect(read()).toEqual({ page: 2, asset: 'extra' });
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  expect(mockNative.setPageWithoutAnimation.mock.calls).toEqual([[1]]);
  tap('viewer-ask');
  expect(props('Tool').tool).toMatchObject({ kind: 'assistant', asset: { id: 'extra' } });
  act(props('Tool').onClose);
  const reuse = tree.root.findAllByProps({ testID: 'viewer-reuse-settings' }).find((n) => n.props.onPress)!.props
    .onPress;
  act(() => {
    reuse();
    reuse();
  });
  expect(tree.root.findAllByType('Tool' as any)).toHaveLength(1);
  expect(props('Tool').tool).toMatchObject({ kind: 'parameters', asset: { id: 'extra' } });
  act(props('Tool').onClose);
  tap('viewer-close');
  expect(tree.root.findByType(ResultCaption).props.item.assetId).toBe('extra');
  expect(id('run-dot-1').accessibilityState.selected).toBe(true);
});

test.each(['finger', 'arrival', 'thumbnail'] as const)(
  'Results follows the visible print on a %s turn, before landing and through a reversal',
  async (how) => {
    const { first, both } = cabin();
    if (how === 'arrival') {
      render(first);
      act(() => tree.root.findByType(ResultFrame).props.onDisplay());
    }
    render(both);
    const previous = tree.root.findAllByType(ResultFrame);
    const focus = () => [
      props('Outputs').value,
      tree.root.findByType(ResultCaption).props.item?.assetId,
      id('run-dot-1').accessibilityState.selected,
      onSelection.mock.calls.at(-1)?.[0],
    ];
    const original = ['0', 'new', false, 'new'];
    const neighbour = ['1', 'extra', true, 'extra'];
    if (how === 'arrival') act(() => previous[1].props.onDisplay());
    if (how === 'thumbnail') tap('run-dot-1');
    if (how === 'finger') beginDrag();
    else {
      expect(mockNative.setPage.mock.calls).toEqual([[1]]);
      expect(props('Pager').automatic).toBe(how === 'arrival');
      expect(focus()).toEqual(original);
    }
    scrollToPage(0.38);
    expect(focus()).toEqual(original);
    scrollToPage(heldOffset);
    expect(focus()).toEqual(neighbour);
    expect(id('run-choose-output').accessibilityLabel).toContain('2 of 2');
    expect(tree.root.findAllByType(ResultFrame)).toEqual(previous);
    if (how !== 'finger') beginDrag();
    scrollToPage(0.43);
    expect(focus()).toEqual(original);
    scrollToPage(0.62);
    expect(focus()).toEqual(neighbour);
    selected(1);
    expect(focus()).toEqual(neighbour);
    expect(mockNative.setPage.mock.calls).toEqual(how === 'finger' ? [] : [[1]]);
    expect(mockNative.setPageWithoutAnimation).not.toHaveBeenCalled();
    await act(async () => id('run-save-result').onPress());
    await act(async () => id('run-share-result').onPress());
    expect(mockSave.mock.calls).toEqual([[{ uri: shared, assetId: 'extra', kind: 'image' }]]);
    expect(mockShare.mock.calls).toEqual(mockSave.mock.calls);
    tap('run-result-1');
    expect(props('Viewer').initialIndex).toBe(1);
  },
);

test('save and share are inert over two viewer pages and use the landed id on the first tap', async () => {
  const { both } = cabin();
  mockRealViewer = true;
  render(both);
  tap('run-result-0');
  act(() => id('viewer-stage').onLayout({ nativeEvent: { layout: { width: 393, height: 852 } } }));
  const inside = () => tree.root.findByProps({ testID: 'viewer-stage' });
  const send = (label: string) => act(() => inside().findByProps({ label }).props.onPress());
  act(() =>
    props('ViewerList').onScroll({ nativeEvent: { contentOffset: { x: 245.51 }, layoutMeasurement: { width: 393 } } }),
  );
  send('Save to Photos');
  send('Share');
  expect(mockSave).not.toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
  act(() =>
    props('ViewerList').onMomentumScrollEnd({
      nativeEvent: { contentOffset: { x: 393 }, layoutMeasurement: { width: 393 } },
    }),
  );
  send('Save to Photos');
  send('Share');
  expect(mockSave.mock.calls).toEqual([[{ uri: shared, assetId: 'extra', kind: 'image' }]]);
  expect(mockShare.mock.calls).toEqual(mockSave.mock.calls);
  tap('viewer-close');
  expect(mockNative.setPage).not.toHaveBeenCalled();
});

test('a download filling the leading slot mid-drag stays there and does not redirect the finger', () => {
  const { first, both } = cabin();
  render({ ...first, pendingResults: 1 });
  beginDrag();
  scrollToPage(heldOffset);
  expect(onSelection).toHaveBeenLastCalledWith(undefined);
  expect(tree.root.findAllByProps({ testID: 'run-save-result' })).toHaveLength(0);
  render(both);
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  expect(id('run-dot-1').accessibilityState.selected).toBe(true);
  selected(1);
  expect(mockNative.setPage).not.toHaveBeenCalled();
});

test('old worklet positions cannot reselect a reused URL in a new run or after hiding the preview', () => {
  const { next, old } = sameUrlRuns();
  render(next);
  mockPageEvents = [];
  scrollToPage(0.61);
  scrollToPage(1);
  const resume = () => act(() => mockPageEvents!.splice(0).forEach((f) => f()));
  render({ ...old, generatedMedia: [shared, shared], assetIds: ['old', 'extra'] });
  resume();
  expect(props('Outputs').value).toBe('0');
  expect(onSelection).toHaveBeenLastCalledWith('old');
  render(next);
  beginDrag();
  scrollToPage(0.61);
  scrollToPage(1);
  render(next, false);
  resume();
  render(next);
  expect(props('Outputs').value).toBe('0');
  expect(onSelection).toHaveBeenLastCalledWith('new');
});

test('switching to reduced motion after crossing the midpoint finishes the turn without replaying it', () => {
  const { both } = cabin();
  render(both);
  tap('run-dot-1');
  scrollToPage(heldOffset);
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  mockReduced = true;
  render({ ...both });
  expect(mockNative.setPageWithoutAnimation.mock.calls).toEqual([[1]]);
  scrollToPage(0.35);
  expect(onSelection).toHaveBeenLastCalledWith('extra');
  selected(1);
  mockReduced = false;
  render({ ...both });
  expect(mockNative.setPage.mock.calls).toEqual([[1]]);
  expect(onSelection.mock.calls.filter(([id]) => id === 'extra')).toHaveLength(1);
});

test('a Web viewer does not receive a second Escape on modal keyup after a nested sheet handles keydown', () => {
  const platform = jest.replaceProperty(Platform, 'OS', 'web');
  try {
    mockRealViewer = true;
    render(cabin().both);
    tap('run-result-0');
    expect(props('Modal').visible).toBe(true);
    expect(props('Modal').onRequestClose).toBeUndefined();
  } finally {
    platform.restore();
  }
});

test.each(['save', 'share', 'ask'])(
  'holding %s claims the first work. A manual change cancels the press, including a turn back',
  async (action) => {
    const { first, both } = cabin();
    const perform = action === 'ask' ? mockAsk : action === 'share' ? mockShare : mockSave;
    const tool = () => id('run-' + action + '-result');
    render(first);
    act(() => tree.root.findByType(ResultFrame).props.onDisplay());
    act(() => tool().onPressIn());
    render(both);
    act(() => tree.root.findAllByType(ResultFrame)[1].props.onDisplay());
    expect(mockNative.setPage).not.toHaveBeenCalled();
    expect(onSelection.mock.calls.at(-1)?.[0]).toBe('new');
    await act(async () => tool().onPress());
    expect(perform).toHaveBeenCalledTimes(1);
    expect(perform.mock.calls.at(-1)?.[0]).toMatchObject(
      action === 'ask' ? { params: { assetId: 'new' } } : { assetId: 'new' },
    );
    for (const index of [1, 0]) {
      act(() => tool().onPressIn());
      beginDrag();
      scrollToPage(index === 1 ? 0.68 : 0.23);
      selected(index);
      await act(async () => tool().onPress());
      expect(perform).toHaveBeenCalledTimes(index === 1 ? 1 : 2);
      await act(async () => tool().onPress());
      const assetId = index === 1 ? 'extra' : 'new';
      expect(perform.mock.calls.at(-1)?.[0]).toMatchObject(action === 'ask' ? { params: { assetId } } : { assetId });
    }
    expect(perform).toHaveBeenCalledTimes(3);
  },
);

describe.each([0, 1])('a viewer turn starting on slot %i', (start) => {
  test.each(['ask', 'reuse-settings', 'save', 'share'])(
    'cancels a held %s at the midpoint, then accepts a fresh tap on the announced, settling work',
    async (tool) => {
      mockRealActions = tool === 'ask' || tool === 'reuse-settings';
      mockRealViewer = true;
      render(cabin().both);
      if (start) tap('run-dot-1');
      tap('run-result-' + start);
      act(() => id('viewer-stage').onLayout({ nativeEvent: { layout: { width: 393, height: 852 } } }));
      const key = 'viewer-' + tool;
      const button = () =>
        tree.root.findAllByProps({ testID: key }).find((n) => n.props.onPress && n.props.onTouchStart)!.props;
      const position = () =>
        tree.root.findByProps({ accessibilityLabel: 'Media position' }).props.accessibilityValue.now;
      expect(position()).toBe(start + 1);
      act(() => button().onTouchStart());
      const next = 1 - start;
      const idAt = ['new', 'extra'][next];
      const move = (p: number, event = 'onScroll') =>
        act(() =>
          props('ViewerList')[event]({
            nativeEvent: {
              contentOffset: { x: p * 393 },
              layoutMeasurement: { width: 393 },
              targetContentOffset: { x: next * 393 },
            },
          }),
        );
      move(start, 'onScrollBeginDrag');
      move(start ? 0.38 : 0.62);
      expect(position()).toBe(next + 1);
      move(start ? 0.32 : 0.68, 'onScrollEndDrag');
      await act(async () => button().onPress());
      expect(tree.root.findAllByType('Tool' as any)).toHaveLength(0);
      expect(mockSave).not.toHaveBeenCalled();
      expect(mockShare).not.toHaveBeenCalled();
      act(() => button().onTouchStart());
      await act(async () => button().onPress());
      expect(onSelection).toHaveBeenLastCalledWith(idAt);
      if (mockRealActions)
        expect(props('Tool').tool).toMatchObject({
          kind: tool === 'ask' ? 'assistant' : 'parameters',
          asset: { id: idAt },
        });
      else
        expect((tool === 'share' ? mockShare : mockSave).mock.calls).toEqual([
          [{ uri: shared, assetId: idAt, kind: 'image' }],
        ]);
    },
  );
});
