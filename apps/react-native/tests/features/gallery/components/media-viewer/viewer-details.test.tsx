import { Modal } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import HistoryGalleryPage from '@/app/workflow/[serverId]/run/history';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { MediaTile } from '@/features/gallery/components/media-tile';
import { router, usePathname, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from '@/services/media-library';
import { saveWorkflowThumbnail, getGeneratedMedia, deleteGeneratedMedia } from '@/services/image-storage';
import { showToast } from '@/utils/toast';
import { MediaViewer } from '@/features/gallery/components/media-viewer';
import { getAssetWorkflow, useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { ViewerOverflowMenu } from '@/features/gallery/components/media-viewer/viewer-overflow-menu';
import { Sheet } from '@/components/ui/design-system/overlays';
import { ItemRow, Property } from '@/components/ui/design-system/sheet-content';
import { Action } from '@/components/ui/design-system/primitives';
import { Notice } from '@/components/ui/design-system/notice';
import { CloseButton } from '@/components/ui/design-system/close-button';

jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/features/generation/components/media-preview/result-compare', () => ({
  ...jest.requireActual('@/features/generation/components/media-preview/result-compare'),
  Comparison: 'Comparison',
}));
jest.mock('@/features/generation/components/reuse-settings', () => ({ ReuseSettings: 'Parameters' }));
jest.mock('@/features/ai-assistant/components/asset-agent', () => ({ AssetAgent: 'AssetAgent' }));
jest.mock('expo-router', () => ({
  router: { navigate: jest.fn(), dismissTo: jest.fn(), push: jest.fn() },
  usePathname: jest.fn(),
  useLocalSearchParams: jest.fn(),
  useRouter: () => ({ back: jest.fn() }),
}));
jest.mock('@/features/quick-action/services/incoming-file', () => ({ receiveFile: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: class {
    exists = true;
  },
}));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn(), shareAsync: jest.fn() }));
jest.mock('@/services/media-library', () => ({ requestPermissionsAsync: jest.fn(), saveToLibraryAsync: jest.fn() }));
jest.mock('@/services/image-storage', () => ({
  saveWorkflowThumbnail: jest.fn(),
  getGeneratedMedia: jest.fn(),
  deleteGeneratedMedia: jest.fn(),
}));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: () => null }));
jest.mock('@/features/gallery/components/media-tile', () => ({ MediaTile: () => null }));
jest.mock('@/features/gallery/components/media-selection-app-bar', () => ({ MediaSelectionAppBar: () => null }));
jest.mock('@/components/ui/design-system/interaction-motion', () =>
  jest.requireActual('@/components/ui/design-system/media-grid-motion'),
);
jest.mock('expo-status-bar', () => ({ StatusBar: () => null }));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/utils/toast', () => ({
  AppToast: () => null,
  showToast: { success: jest.fn(), info: jest.fn(), error: jest.fn() },
}));
jest.mock('@/utils/uuid', () => {
  let n = 0;
  return { generateUUID: () => 'fixture-' + ++n };
});
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: jest.requireActual('zustand').create(() => ({ assets: [] })),
  getAssetWorkflow: jest.fn(),
}));
jest.mock('@/features/server/utils/server-sync', () => ({}));
jest.mock('@/features/gallery/components/media-viewer/use-viewer-motion', () => ({
  useViewerMotion: ({ onClose }: any) => ({ close: onClose, closing: false, progress: { get: () => 1 } }),
}));
jest.mock('@/features/gallery/components/media-viewer/media-viewer-page', () => ({}));
jest.mock('@/components/ui/design-system/glass', () => ({
  floatingSurfaces: false,
  GlassScope: ({ children }: any) => children,
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.dark,
  Action: () => null,
  StateIcon: () => null,
  Row: ({ children }: any) => children,
  Copy: () => null,
}));
jest.mock('@/components/ui/design-system/edge-fade', () => ({ EdgeFade: () => null }));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: () => null }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/features/gallery/components/media-viewer/work-print', () => ({ WorkHeader: () => null }));
jest.mock('@/features/gallery/components/media-viewer/viewer-overflow-menu', () => ({
  ViewerOverflowMenu: () => null,
}));
jest.mock('@/components/ui/design-system/popover-menu', () => ({ TriggerMenu: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children, open }: any) => (open ? children : null),
  SheetActions: ({ children }: any) => children,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  PropertyList: ({ children }: any) => children,
  Property: () => null,
  ItemRow: () => null,
  SheetLoading: () => null,
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/constants/icons', () => ({
  MoreHorizontal: () => null,
  Continue: () => null,
  Info: () => null,
  MessageCircle: () => null,
}));
jest.mock('@gorhom/bottom-sheet', () => ({
  BottomSheetModalProvider: ({ children }: any) => children,
  useBottomSheetModal: () => ({ dismiss: jest.fn() }),
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: any) => children,
  SafeAreaView: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 48, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: ({ children }: any) => children }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => ({
  useAnimatedReaction: () => {},
  __esModule: true,
  useSharedValue: (v: unknown) => ({ get: () => v, set: () => {} }),
  useAnimatedStyle: (read: () => unknown) => read(),
  default: { View: jest.requireActual('react-native').View },
}));

const store = useWorkflowStore.getState;
const onClose = jest.fn();
const serverId = 'studio';
const path = 'file:///private/app/result.png';
const copy = 'file:///pool/cover.jpg';
const before = 'file:///pool/old.jpg';
const graph = {
  '77': { id: '77', inputs: { text: 'private-prompt' }, class_type: 'SaveImage', _meta: { title: 'Snapshot name' } },
};
let tree: ReactTestRenderer;
let workflowId: string;
let asset: MediaAsset;
function entries(): { key: string; label: string; onPress: () => void }[] {
  const menu = tree.root.findByType(ViewerOverflowMenu).props;
  return menu.entries.map((row: { key: string; label: string }) => ({ ...row, onPress: () => menu.onSelect(row.key) }));
}
const entry = (key: string) => entries().find((item) => item.key === key)!.onPress;
const action = (label: string) =>
  tree.root.findAllByType(ItemRow).find((r) => r.props.title === label)?.props.onPress ??
  tree.root.findAllByType(Action).find((node) => node.props.children === label || node.props.label === label)?.props
    .onPress;
const facts = () =>
  Object.fromEntries(
    tree.root.findAllByType(Property).map(({ props }) => [props.label, props.loading ? 'Loading' : props.value]),
  );
const sheet = () => tree.root.findByType(Sheet).props;
const openDetails = async () => act(async () => entry('details')());
function changeAddress() {
  useServersStore.setState(({ servers }) => ({
    servers: [{ ...servers[0], host: 'other.example', name: 'Different destination', tokenSlot: 'revision-B' }],
  }));
}
async function mount({
  from = 'gallery',
  viewOnly = false,
}: { from?: 'gallery' | 'history' | 'results'; viewOnly?: boolean } = {}) {
  jest
    .mocked(usePathname)
    .mockReturnValue(
      from === 'gallery' ? '/gallery' : '/workflow/studio/run/' + (from === 'history' ? 'history' : workflowId),
    );
  useMediaStore.setState({ assets: [asset] });
  await act(async () => {
    tree = create(
      <MediaViewer
        visible
        initialIndex={0}
        onClose={onClose}
        onDelete={jest.fn()}
        items={[{ uri: asset.path, kind: asset.kind, assetId: asset.id }]}
        viewOnly={viewOnly}
        {...(from !== 'gallery' && { workflowId, serverId })}
      />,
    );
  });
}
beforeEach(async () => {
  await Promise.all([useWorkflowStore.persist.rehydrate(), useServersStore.persist.rehydrate()]);
  useWorkflowStore.setState({ workflow: [], assets: [], bindings: [], hiddenServerWorkflows: {} });
  useServersStore.setState({
    servers: [{ id: serverId, name: 'Current name', host: 'a.example', port: 8188, useSSL: 'Auto', status: 'offline' }],
  });
  workflowId = store().addWorkflow({ name: 'Renamed', serverId, thumbnail: before, data: {}, addMethod: 'file' });
  asset = {
    id: 'work',
    path,
    kind: 'image',
    serverId,
    workflowId,
    metadata: {
      timestamp: '2026-04-18T02:00:00Z',
      originalUrl: 'https://example.test/?token=private-value',
      sourceId: JSON.stringify(['original.png', 'private-folder', 'output']),
      workflowKey: 'snap-key',
      outputNode: { id: '77', title: 'Final frame' },
      producedBy: {
        serverId,
        serverName: 'Original server',
        workflowBindingId: workflowId,
        workflowAssetId: store().bindings[0].assetId,
        workflowName: 'Coastline',
      },
    },
  };
  jest.clearAllMocks();
  jest.mocked(getAssetWorkflow).mockResolvedValue(graph);
  jest.mocked(Sharing.isAvailableAsync).mockResolvedValue(true);
  jest.mocked(MediaLibrary.requestPermissionsAsync).mockResolvedValue({ granted: true } as any);
  jest.mocked(saveWorkflowThumbnail).mockResolvedValue({ path: copy });
});
afterEach(() => act(() => tree?.unmount()));

it('gets the node and names at generation time, reads the snapshot on demand and opens the current binding after dismissal', async () => {
  await mount();
  expect(entries().map(({ label }) => label)).toEqual([
    'Parameters',
    'Ask assistant',
    'Save image',
    'Share',
    'Use as cover',
    'Details',
    'Delete image',
  ]);
  expect(getAssetWorkflow).not.toHaveBeenCalled();
  await openDetails();
  expect(sheet().title).toBe('Details');
  expect(facts()).toEqual({
    Workflow: 'Coastline',
    Server: 'Original server',
    Output: 'Final frame',
    Format: 'PNG',
    Created: expect.any(String),
    Snapshot: '1 node',
  });
  expect(JSON.stringify(facts())).not.toMatch(/private|file:|https:|snap-key/);
  const open = action('Open workflow');
  act(() => {
    open();
    open();
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(router.navigate).not.toHaveBeenCalled();
  const dismiss = sheet().onDismiss;
  act(() => {
    dismiss();
    dismiss();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(router.navigate).toHaveBeenCalledTimes(1);
  expect(router.navigate).toHaveBeenCalledWith({
    pathname: '/workflow/[serverId]/run/[workflowId]',
    params: { serverId, workflowId },
  });
  expect(onClose.mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(router.navigate).mock.invocationCallOrder[0]);
});

it.each(['history', 'results'] as const)(
  'returns to the active workflow from %s without opening a duplicate Run',
  async (from) => {
    await mount({ from });
    await openDetails();
    act(action('Open workflow'));
    act(sheet().onDismiss);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.dismissTo).toHaveBeenCalledTimes(from === 'history' ? 1 : 0);
  },
);

it('returns to the same work from Details and ignores a stale open after the destination disappears', async () => {
  await mount();
  await openDetails();
  act(tree.root.findByType(CloseButton).props.onPress);
  expect(sheet().open).toBe(false);
  act(sheet().onDismiss);
  expect(onClose).not.toHaveBeenCalled();
  await openDetails();
  act(action('Open workflow'));
  act(changeAddress);
  act(sheet().onDismiss);
  expect(router.navigate).not.toHaveBeenCalled();
  expect(showToast.info).toHaveBeenCalledWith('Workflow unavailable', expect.any(String));
});

it.each(['removed', 'retargeted', 'rebound'] as const)(
  'keeps local actions and original details for a %s target',
  async (condition) => {
    if (condition === 'removed') store().removeWorkflow(workflowId);
    if (condition === 'retargeted') changeAddress();
    if (condition === 'rebound') asset.metadata.producedBy!.workflowAssetId = 'other';
    await mount();
    expect(entries().map(({ key }) => key)).toEqual(['parameters', 'assistant', 'save', 'share', 'details', 'delete']);
    await openDetails();
    expect(action('Open workflow')).toBeUndefined();
    expect(facts()).toMatchObject({ Workflow: 'Coastline', Server: 'Original server', Snapshot: '1 node' });
    act(sheet().onClose);
    act(sheet().onDismiss);
    await act(async () => action('Save to Photos')());
    await act(async () => action('Share')());
    expect(Sharing.shareAsync).not.toHaveBeenCalled();
    await act(async () => tree.root.findByProps({ testID: 'work-share-system' }).props.onPress());
    expect(MediaLibrary.saveToLibraryAsync).toHaveBeenCalledWith(path);
    expect(Sharing.shareAsync).toHaveBeenCalledWith(path);
  },
);

it('uses a matching new destination for its own video, shows safe fields only and retries a snapshot read', async () => {
  changeAddress();
  asset.metadata.destination = 'revision-B';
  asset.kind = 'video';
  asset.path = 'file:///private/untitled.mp4?api=private';
  asset.metadata.outputNode = { id: '77' };
  asset.metadata.sourceId = JSON.stringify(['/private/folder/file.php']);
  jest.mocked(getAssetWorkflow).mockRejectedValueOnce(new Error('private read error'));
  await mount();
  expect(entries().map(({ key }) => key)).toEqual(['parameters', 'assistant', 'save', 'share', 'details', 'delete']);
  await openDetails();
  expect(facts()).toMatchObject({ Output: 'Not recorded', Format: 'MP4', Snapshot: 'Unavailable' });
  expect(action('Open workflow')).toBeDefined();
  await act(async () => tree.root.findByType(Notice).props.action.onPress());
  expect(facts()).toMatchObject({ Output: 'Snapshot name', Snapshot: '1 node' });
  expect(JSON.stringify(facts())).not.toMatch(/private|revision-B/);
});

it('shows a safe legacy filename without issuing an unnecessary read', async () => {
  delete asset.metadata.outputNode;
  delete asset.metadata.workflowKey;
  asset.metadata.timestamp = 'invalid';
  await mount();
  await openDetails();
  expect(facts()).toMatchObject({ Output: 'original.png', Snapshot: 'Not recorded', Created: 'Not recorded' });
  expect(getAssetWorkflow).not.toHaveBeenCalled();
});

it('never exposes the viewer menu for a streamed input preview', async () => {
  await mount({ viewOnly: true });
  expect(tree.root.findAllByType(ViewerOverflowMenu)).toHaveLength(0);
  expect(tree.root.findAllByType(Action)).toHaveLength(0);
  expect(getAssetWorkflow).not.toHaveBeenCalled();
});

it('accepts a single cover tap, updates only the thumbnail, and leaves the current graph and name intact', async () => {
  await mount();
  const choose = entry('thumbnail');
  await act(async () => {
    choose();
    choose();
    store().updateWorkflow(workflowId, { name: 'Later edit', data: graph });
  });
  expect(jest.mocked(saveWorkflowThumbnail).mock.calls).toEqual([
    [{ serverId, workflowId, imageUri: path }],
    [{ serverId, workflowId, imageUri: before, delete: true }],
  ]);
  expect(store().workflow[0]).toMatchObject({ thumbnail: copy, name: 'Later edit', data: graph });
  expect(showToast.success).toHaveBeenCalledWith('Thumbnail updated');
});

it.each(['cover', 'workflow', 'address', 'file'] as const)(
  'discards a new orphan and never announces success when the %s changes while copying',
  async (change) => {
    await mount();
    let finish!: (value: { path: string }) => void;
    jest.mocked(saveWorkflowThumbnail).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    act(entry('thumbnail'));
    expect(saveWorkflowThumbnail).toHaveBeenCalledTimes(1);
    act(() => {
      if (change === 'cover') store().updateWorkflow(workflowId, { thumbnail: 'new-pick' });
      if (change === 'workflow') store().removeWorkflow(workflowId);
      if (change === 'address') changeAddress();
      if (change === 'file') useMediaStore.setState({ assets: [] });
    });
    await act(async () => finish({ path: copy }));
    expect(saveWorkflowThumbnail).toHaveBeenLastCalledWith({ serverId, workflowId, imageUri: copy, delete: true });
    expect(showToast.success).not.toHaveBeenCalled();
    expect(showToast.error).toHaveBeenCalledWith('Could not update thumbnail', expect.stringMatching(/changed/));
    expect(store().assets[0].thumbnail).toBe(change === 'cover' ? 'new-pick' : before);
  },
);

it('keeps a stale or failed cover request from updating another record and releases the lock on failure', async () => {
  await mount();
  jest.mocked(saveWorkflowThumbnail).mockRejectedValueOnce(new Error('copy failed'));
  await act(async () => entry('thumbnail')());
  expect(store().workflow[0].thumbnail).toBe(before);
  expect(showToast.success).not.toHaveBeenCalled();
  const previous = entry('thumbnail');
  await act(async () => {
    await store().removeWorkflow(workflowId);
  });
  await act(async () => previous());
  expect(saveWorkflowThumbnail).toHaveBeenCalledTimes(1);
});

it('locks a repeated Photos request, explains a refusal, then permits a retry', async () => {
  await mount();
  jest
    .mocked(MediaLibrary.requestPermissionsAsync)
    .mockResolvedValueOnce({ granted: false, canAskAgain: false } as any);
  const save = action('Save to Photos');
  await act(async () => {
    save();
    save();
  });
  expect(MediaLibrary.requestPermissionsAsync).toHaveBeenCalledTimes(1);
  expect(MediaLibrary.saveToLibraryAsync).not.toHaveBeenCalled();
  expect(showToast.error).toHaveBeenCalledWith('Photos access needed', expect.stringMatching(/Settings/));
  await act(async () => action('Save to Photos')());
  expect(MediaLibrary.saveToLibraryAsync).toHaveBeenCalledWith(path);
});

it('drops a snapshot read that finishes after returning to the viewer and reopening Details', async () => {
  delete asset.metadata.outputNode!.title;
  let resolve!: (snapshot: typeof graph) => void;
  jest.mocked(getAssetWorkflow).mockReturnValueOnce(
    new Promise((finish) => {
      resolve = finish;
    }),
  );
  await mount();
  await openDetails();
  expect(facts().Snapshot).toBe('Loading');
  act(sheet().onClose);
  act(sheet().onDismiss);
  await openDetails();
  expect(facts().Output).toBe('Snapshot name');
  await act(async () => resolve({ '77': { ...graph['77'], _meta: { title: 'Obsolete' } } }));
  expect(facts().Output).toBe('Snapshot name');
});

it('selects the exact saved gallery entry even if a newer web result reused its URL', async () => {
  changeAddress();
  await mount();
  const other = {
    ...asset,
    id: 'new',
    metadata: { ...asset.metadata, destination: 'revision-B', outputNode: { id: '55', title: 'Other' } },
  };
  act(() => {
    useMediaStore.setState({ assets: [other, asset] });
  });
  expect(entries().map(({ key }) => key)).toEqual(['parameters', 'assistant', 'save', 'share', 'details', 'delete']);
  await openDetails();
  expect(facts().Output).toBe('Final frame');
  expect(action('Open workflow')).toBeUndefined();
});

async function mountHistory(assets: MediaAsset[]) {
  jest.mocked(usePathname).mockReturnValue('/workflow/studio/run/history');
  jest.mocked(useLocalSearchParams).mockReturnValue({ serverId, workflowId });
  useMediaStore.setState({ assets });
  jest.mocked(getGeneratedMedia).mockResolvedValueOnce(assets);
  await act(async () => {
    tree = create(<HistoryGalleryPage />);
  });
  const grid = tree.root.findAll((node) => node.props.testID === 'history-grid' && node.props.renderItem, {
    deep: false,
  })[0];
  act(() => grid.props.onLayout({ nativeEvent: { layout: { width: 320, height: 600 } } }));
}
function openTile(index: number) {
  const tile = tree.root.findAllByType(MediaTile)[index];
  act(() => tile.props.onPress(tile.props.assetId));
}

it('opens the older History tile at a reused URL with its own facts, without the new target’s cover and Open actions', async () => {
  changeAddress();
  asset.metadata.promptId = 'shared';
  const newer: MediaAsset = {
    ...asset,
    id: 'new',
    metadata: {
      ...asset.metadata,
      destination: 'revision-B',
      timestamp: '2026-04-19T02:00:00Z',
      outputNode: { id: '55', title: 'Other' },
    },
  };
  await mountHistory([newer, asset]);
  openTile(1);
  await act(async () => {});
  expect(entries().map((item) => item.key)).toEqual(['parameters', 'assistant', 'save', 'share', 'details', 'delete']);
  await openDetails();
  expect(facts().Output).toBe('Final frame');
  expect(action('Open workflow')).toBeUndefined();
  act(sheet().onClose);
  act(sheet().onDismiss);
  act(tree.root.findByType(MediaViewer).props.onClose);
  openTile(0);
  expect(entries().map((item) => item.key)).toContain('thumbnail');
  await openDetails();
  expect(facts().Output).toBe('Other');
  expect(action('Open workflow')).toBeDefined();
});

it('deleting the only video on page three keeps the pager on its successor instead of remounting at page one', async () => {
  const records = ['a.png', 'b.png', 'c.mp4', 'd.png', 'e.png'].map((id, i): MediaAsset => ({
    ...asset,
    id,
    path: 'file:///media-v2/' + id,
    kind: i === 2 ? 'video' : 'image',
    metadata: { ...asset.metadata, promptId: 'run', timestamp: new Date(1700000000000 + i * 1000).toISOString() },
  }));
  await mountHistory(records);
  const remaining = records.filter((item) => item.kind === 'image');
  jest.mocked(getGeneratedMedia).mockResolvedValueOnce(remaining);
  openTile(0);
  const position = () =>
    tree.root.findAll(
      (node) => node.props.accessibilityLabel === 'Media position' && node.props.onAccessibilityAction,
      { deep: false },
    )[0].props;
  const next = () => act(() => position().onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
  next();
  next();
  expect(position().accessibilityValue).toMatchObject({ now: 3, max: 5 });
  act(entry('delete'));
  await act(async () => tree.root.findByType(ConfirmDialog).props.onConfirm());
  expect(deleteGeneratedMedia).toHaveBeenCalledWith([records[2].path], [records[2].id]);
  expect(tree.root.findByType(Modal).props.visible).toBe(true);
  expect(position().accessibilityValue).toMatchObject({ now: 3, max: 4 });
  await act(async () => action('Save to Photos')());
  expect(MediaLibrary.saveToLibraryAsync).toHaveBeenLastCalledWith(records[3].path);
});

const layer = (type: 'Parameters' | 'AssetAgent') => tree.root.findByType(type as any).props;
const viewerButton = (testID: string) => tree.root.findAllByProps({ testID }).find((el) => el.props.onPress)!.props;
const native = () => tree.root.findByType(Modal).props;
function mountViewer(shown = true) {
  const scene = (
    <MediaViewer
      items={[
        { uri: path, kind: 'image', assetId: 'other' },
        { uri: path, kind: 'image', assetId: asset.id },
      ]}
      initialIndex={0}
      visible={shown}
      onClose={onClose}
    />
  );
  tree.update(scene);
}
async function openSecond() {
  useMediaStore.setState({ assets: [{ ...asset, id: 'other' }, asset] });
  await act(async () => {
    tree = create(
      <MediaViewer
        items={[
          { uri: path, kind: 'image', assetId: 'other' },
          { uri: path, kind: 'image', assetId: asset.id },
        ]}
        initialIndex={0}
        visible
        onClose={onClose}
      />,
    );
  });
  act(() => native().onShow());
  act(() =>
    tree.root
      .findByProps({ accessibilityLabel: 'Media position' })
      .props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }),
  );
}
function restoredCopy() {
  useServersStore.setState(({ servers }) => ({ servers: [...servers, { ...servers[0], id: 'b', host: 'b.example' }] }));
  return store().addWorkflow({ name: 'Independent', serverId: 'b', data: {}, addMethod: 'file' });
}
const openParameters = async () => act(async () => viewerButton('viewer-reuse-settings').onPress());
const ask = async () => act(async () => viewerButton('viewer-ask').onPress());

test('the second same-address image survives Back to image and the Android assistant Back action', async () => {
  await openSecond();
  await openParameters();
  const panel = layer('Parameters');
  expect(panel.assetId).toBe(asset.id);
  act(panel.onClose);
  await ask();
  const agent = layer('AssetAgent');
  expect(agent.assetId).toBe(asset.id);
  act(native().onRequestClose);
  expect(tree.root.findAllByType('AssetAgent' as any)).toHaveLength(0);
  expect(tree.root.findByProps({ accessibilityLabel: 'Media position' }).props.accessibilityValue.now).toBe(2);
  await openParameters();
  expect(layer('Parameters').assetId).toBe(asset.id);
  act(() => {
    panel.onRestored('obsolete', 'copy');
    agent.onOpenSettings();
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(router.push).not.toHaveBeenCalled();
});

test.each(['settings', 'assistant', 'start', 'restored'] as const)(
  'the %s exit waits for its own native dismissal and dispatches once',
  async (exit) => {
    await openSecond();
    const dismiss = native().onDismiss;
    let copyId = '';
    if (exit === 'restored')
      act(() => {
        copyId = restoredCopy();
      });
    if (exit === 'settings' || exit === 'assistant') {
      await ask();
      const layerProps = layer('AssetAgent');
      const next = () => (exit === 'settings' ? layerProps.onOpenSettings() : layerProps.onOpenDraft(asset.id));
      act(() => {
        next();
        next();
      });
    } else {
      await openParameters();
      const panel = layer('Parameters');
      const next = () => (exit === 'start' ? panel.onStartEditing(asset.id) : panel.onRestored('b', copyId));
      act(() => {
        next();
        next();
      });
    }
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    act(() => mountViewer(false));
    expect(router.push).not.toHaveBeenCalled();
    act(() => {
      dismiss();
      dismiss();
    });
    expect(router.push).toHaveBeenCalledTimes(1);
    const pathname = '/workflow/[serverId]/run/[workflowId]';
    const params =
      exit === 'restored'
        ? { serverId: 'b', workflowId: copyId }
        : { serverId, workflowId, reuseAssetId: asset.id, ...(exit === 'assistant' && { ask: '1' }) };
    expect(jest.mocked(router.push).mock.calls[0]).toEqual([
      exit === 'settings' ? '/settings/ai-assistant' : { pathname, params },
    ]);
  },
);

test.each(['rebound', 'retargeted', 'deleted', 'reopened', 'replaced'])(
  'a %s destination cannot open a stale draft after dismissal',
  async (change) => {
    await openSecond();
    await openParameters();
    const dismiss = native().onDismiss;
    const panel = layer('Parameters');
    act(() => panel.onStartEditing(asset.id));
    act(() => mountViewer(false));
    await act(async () => {
      if (change === 'reopened') mountViewer(true);
      if (change === 'retargeted') changeAddress();
      if (change === 'deleted') useMediaStore.setState({ assets: [] });
      if (change === 'replaced') useMediaStore.setState({ assets: [{ ...asset }] });
      if (change === 'rebound')
        useWorkflowStore.setState({ bindings: store().bindings.map((b) => ({ ...b, assetId: 'substitute' })) });
    });
    act(() => dismiss());
    expect(router.push).not.toHaveBeenCalled();
    if (change === 'reopened') expect(native().visible).toBe(true);
    else expect(showToast.info).toHaveBeenCalledWith('Settings unavailable', expect.any(String));
  },
);

test.each(['address', 'binding'] as const)(
  'a restored copy with a different %s during viewer dismissal is not opened',
  async (what) => {
    await openSecond();
    await openParameters();
    let copyId = '';
    act(() => {
      copyId = restoredCopy();
    });
    const dismiss = native().onDismiss;
    act(() => layer('Parameters').onRestored('b', copyId));
    act(() => mountViewer(false));
    act(() => {
      if (what === 'address')
        useServersStore.setState(({ servers }) => ({
          servers: servers.map((server) => (server.id === 'b' ? { ...server, host: 'new.example' } : server)),
        }));
      else
        useWorkflowStore.setState(({ bindings }) => ({
          bindings: bindings.map((binding) => (binding.id === copyId ? { ...binding, assetId: 'another' } : binding)),
        }));
      dismiss();
    });
    expect(router.push).not.toHaveBeenCalled();
    expect(showToast.info).toHaveBeenCalledWith('The connection or workflow changed. Check your workflow library.');
  },
);

test('viewer compare stays in one visible run, chooses the exact record and returns there on Back', async () => {
  const shared = { ...asset, metadata: { ...asset.metadata, promptId: 'job' } };
  const records = [
    { ...shared, id: 'one', metadata: { ...shared.metadata, timestamp: '2026-04-18T02:00:01Z' } },
    { ...shared, id: 'different-host', serverId: 'another' },
    { ...shared, id: 'reassigned', metadata: { ...shared.metadata, destination: 'new' } },
    { ...shared, id: 'other-run', metadata: { ...shared.metadata, promptId: 'different' } },
    { ...shared, id: 'other-workflow', workflowId: 'different' },
    {
      ...shared,
      id: 'movie',
      kind: 'video' as const,
      metadata: { ...shared.metadata, timestamp: '2026-04-18T02:00:02Z' },
    },
    { ...shared, id: 'two', metadata: { ...shared.metadata, timestamp: '2026-04-18T02:00:03Z' } },
  ];
  useMediaStore.setState({
    assets: [
      ...records,
      { ...shared, id: 'filtered', metadata: { ...shared.metadata, timestamp: '2026-04-18T02:00:04Z' } },
    ],
  });
  await act(async () => {
    tree = create(
      <MediaViewer
        items={records.map((item) => ({ uri: item.path, kind: item.kind, assetId: item.id }))}
        visible
        initialIndex={6}
        onClose={onClose}
      />,
    );
  });
  const panel = () => tree.root.findByType('Comparison' as any).props;
  act(entry('compare'));
  expect(panel().frames.map(({ assetId }: { assetId: string }) => assetId)).toEqual(['one', 'two']);
  expect(panel().labels.map(({ ordinal }: { ordinal: number }) => ordinal)).toEqual([1, 3]);
  act(native().onRequestClose);
  expect(onClose).not.toHaveBeenCalled();
  expect(tree.root.findAllByType('Comparison' as any)).toHaveLength(0);
  act(entry('compare'));
  const comparison = panel();
  act(() => {
    comparison.onSelect(0);
    comparison.onClose();
  });
  expect(tree.root.findByProps({ accessibilityLabel: 'Media position' }).props.accessibilityValue.now).toBe(1);
  await openParameters();
  expect(layer('Parameters').assetId).toBe('one');
  act(layer('Parameters').onClose);
  act(() => {
    useMediaStore.setState({ assets: records.slice(0, 6) });
  });
  expect(entries().some(({ label }) => label === 'Compare')).toBe(false);
});

jest.mock('@/components/ui/design-system/search-field', () => ({ SearchField: 'SearchField' }));
