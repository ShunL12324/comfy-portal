import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { RunCreate } from '@/features/generation/components/run-create';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import type { SavedResults } from '@/features/generation/utils/run-results';

const mockModel = {
  workflowId: 'draft',
  serverId: 's',
  workflow: { '2': {}, '5': {} },
  pins: ['2', '5'],
  itemOf: (id: string) => ({ id, kind: 'node', node: { class_type: id === '5' ? 'KSampler' : 'CLIPTextEncode' } }),
};
let mockAssets: MediaAsset[];
let mockResults: SavedResults;
const mockLayout = { width: 393, height: 852 };
jest.mock('@/features/comfy-node/components/node-display/node-display-provider', () => ({
  useNodeDisplayModel: () => mockModel,
}));
jest.mock('@/features/comfy-node/components/node-display/run-node-list', () => ({ NodeRow: 'Pinned' }));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: 'Viewer' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: () => undefined }));
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: (select: (state: { assets: MediaAsset[] }) => unknown) => select({ assets: mockAssets }),
}));
jest.mock('@/features/generation/context/generation-context', () => ({ useGenerationStatus: () => mockResults }));
jest.mock('@/hooks/use-device-layout', () => ({ useDeviceLayout: () => mockLayout, usePageGutter: () => 21 }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Button' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  Panel: 'Panel',
  Title: 'Title',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ItemList: 'List', ItemRow: 'Row' }));
jest.mock('@/constants/icons', () => ({
  Continue: 'Continue',
  ArrowUp: 'ArrowUp',
  ChevronRight: 'Arrow',
  Eye: 'Eye',
  MessageCircle: 'Message',
  Search: 'Search',
  GalleryStack: 'Stack',
  ArrowRight: 'ArrowRight',
  Workflow: 'Workflow',
}));
jest.mock('@/features/workflow/components/workflow-print', () => ({ WorkflowPrint: 'Fallback' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 32 }) }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated' },
  useDerivedValue: (read: () => number) => ({ get: read }),
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: number) => ({ get: () => v, set: jest.fn() }),
}));
jest.mock('react-native-worklets', () => ({}));
jest.mock('expo-image', () => ({ Image: 'Image' }));

const asset = (id: string, path: string, promptId = 'job'): MediaAsset => ({
  id,
  path,
  kind: 'image',
  serverId: 's',
  workflowId: 'w',
  metadata: { originalUrl: path, timestamp: '2026-12-12T19:00:00Z', promptId },
});
const actions = { onOpen: jest.fn(), onAgent: jest.fn(), onBrowse: jest.fn(), onResults: jest.fn() };
let view: ReactTestRenderer | undefined;
const render = (props: Partial<React.ComponentProps<typeof RunCreate>> = {}) => {
  const tree = <RunCreate workflowId="w" active={false} hasResults={false} {...actions} {...props} />;
  act(() => {
    if (view) view.update(tree);
    else view = create(tree);
  });
};
const get = (name: string) => view!.root.findByType(name as never).props;
const button = (testID: string) => view!.root.findByProps({ testID }).props;
const pins = () => view!.root.findAllByType('Pinned' as never).map((item) => item.props.item.id);
beforeEach(() => {
  jest.clearAllMocks();
  mockAssets = [];
  mockModel.pins = ['2', '5'];
  mockResults = { resultsKey: 'job', generatedMedia: [] };
  mockLayout.width = 393;
  mockLayout.height = 852;
});
afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
});

test('a reference can be inspected without turning it into a saved result', () => {
  const thumbnail = 'file:///cover.png';
  mockAssets = [asset('other', 'file:///another.png')];
  render({ thumbnail, active: true });
  expect(get('Image').source.uri).toBe(thumbnail);
  act(() => button('run-cover').onPress());
  expect(get('Viewer')).toMatchObject({ items: [{ uri: thumbnail, kind: 'image' }], viewOnly: true });
  expect(actions.onResults).not.toHaveBeenCalled();
  expect(view!.root.findAllByProps({ testID: 'run-view-results' })).toHaveLength(0);
});

test('a workflow without a cover only borrows an image from its own connection and binding', () => {
  const older = asset('old', 'file:///old.png');
  mockAssets = [
    { ...older, serverId: 'different' },
    { ...older, workflowId: 'different' },
    { ...older, metadata: { ...older.metadata, producedBy: { workflowBindingId: 'rebound' } } },
    { ...older, metadata: { ...older.metadata, destination: 'new-address' } },
  ];
  render();
  expect(button('run-cover').disabled).toBe(true);
  expect(view!.root.findAllByType('Image' as never)).toHaveLength(0);
  mockAssets.push(older);
  render();
  expect(get('Image').source.uri).toBe(older.path);
  act(() => button('run-cover').onPress());
  expect(get('Viewer').items[0].assetId).toBe('old');
});

test('a save during editing uses the first file from this job, never the newest other job or a recycled URL', () => {
  const first = asset('first', 'file:///first.png');
  const second = asset('second', 'file:///second.png');
  mockAssets = [asset('other', 'file:///other.png', 'other'), second, first];
  mockResults.generatedMedia = [first.path, second.path];
  render({ hasResults: true });
  expect(get('Image').source.uri).toBe(first.path);
  render({ hasResults: true, selectedId: 'second' });
  expect(get('Image').source.uri).toBe(second.path);
  const tag = StyleSheet.flatten(button('run-view-results').style);
  expect(tag).toMatchObject({ left: 12, bottom: 12 });
  expect(tag.right).toBeUndefined();
  act(() => button('run-cover').onPress());
  expect(actions.onResults).toHaveBeenCalledTimes(1);
  mockAssets = [asset('other', second.path, 'next'), first];
  render({ hasResults: true, selectedId: 'second' });
  expect(view!.root.findAllByType('Image' as never)).toHaveLength(0);
});

test('a reused image keeps its own identity, pin order and explicit unpin when more results arrive', () => {
  const original = asset('second', 'file:///same.png');
  mockAssets = [asset('other', original.path, 'other'), original];
  mockResults.generatedMedia = [original.path];
  render({ source: original, hasResults: true });
  expect(pins()).toEqual(['2', '5']);
  act(() => button('run-original').onPress());
  expect(get('Viewer').items[0].assetId).toBe(original.id);
  expect(actions.onResults).not.toHaveBeenCalled();
  act(() => get('Viewer').onClose());
  mockModel.pins = ['2'];
  render({ source: original, hasResults: true });
  expect(pins()).toEqual(['2']);
  mockModel.pins = [];
  render({ source: original, hasResults: true });
  expect(pins()).toEqual([]);
});

test('a short landscape screen keeps one cover beside the controls, not two scrollable copies', () => {
  mockLayout.width = 844;
  mockLayout.height = 390;
  render({ thumbnail: 'file:///cover.png' });
  expect(view!.root.findAllByProps({ testID: 'run-cover' })).toHaveLength(1);
  expect(view!.root.findByProps({ testID: 'run-create' }).findAllByProps({ testID: 'run-cover' })).toHaveLength(0);
  expect(pins()).toEqual(['2', '5']);
});

test('a just-downloaded result cannot replace the unillustrated card before the automatic entrance', () => {
  render({ arriving: true, active: true });
  expect(button('run-cover').disabled).toBe(true);
  const first = asset('first', 'file:///first.png');
  mockAssets = [first];
  render({ arriving: true, active: true });
  expect(button('run-cover').disabled).toBe(true);
  expect(view!.root.findAllByType('Image' as never)).toHaveLength(0);
  mockResults.generatedMedia = [first.path];
  render({ hasResults: true, selectedId: first.id });
  expect(get('Image').source.uri).toBe(first.path);
});

test('a selected print from the same live workflow is distinct from its chosen shelf cover', () => {
  const photo = asset('night', 'file:///night.png');
  const thumbnail = 'file:///shelf.png';
  mockAssets = [asset('other', 'file:///other.png'), photo];
  render({ thumbnail, entryPrint: photo.id });
  expect(get('Image').source.uri).toBe(photo.path);
  act(() => button('run-cover').onPress());
  expect(get('Viewer').items[0].assetId).toBe(photo.id);
  act(() => get('Viewer').onClose());
  render({ thumbnail, entryPrint: photo.id, destination: 'different' });
  expect(get('Image').source.uri).toBe(thumbnail);
  mockAssets = [];
  render({ thumbnail, entryPrint: photo.id });
  expect(get('Image').source.uri).toBe(thumbnail);
});
