import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ReuseSettings } from '@/features/generation/components/reuse-settings';
import { getAssetWorkflow, type MediaAsset } from '@/features/gallery/stores/media-store';

jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'Empty' }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: 'Sheet',
}));
jest.mock('@/components/ui/design-system/primitives', () => ({ Action: 'Action', Copy: 'Copy', Panel: 'Panel' }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ItemList: 'ItemList',
  ItemRow: 'ItemRow',
  SheetLoading: 'Loading',
}));
jest.mock('@/features/workflow/components/restore-workflow', () => ({ RestoreWorkflow: 'Restore' }));
jest.mock('@/features/gallery/components/media-viewer/viewer-details', () => ({ ViewerDetailsSheet: 'Details' }));
jest.mock('@/features/gallery/components/media-viewer/work-print', () => ({ WorkHeader: 'WorkHeader' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: jest.fn() }));
jest.mock('@/features/workflow/stores/node-display-store', () => ({ getNodeDisplay: () => ({}) }));
jest.mock('@/constants/icons', () => ({ Continue: 'Continue', RotateCw: 'RotateCw', Workflow: 'Workflow' }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn() } }));
let mockAssets: MediaAsset[] = [];
let mockServer = { id: 's', host: 'test', tokenSlot: 'slot' };
let mockBinding = { id: 'w', serverId: 's', assetId: 'file' };
jest.mock('@/features/gallery/stores/media-store', () => {
  const getState = () => ({ assets: mockAssets });
  return { getAssetWorkflow: jest.fn(), useMediaStore: Object.assign((pick: any) => pick(getState()), { getState }) };
});
jest.mock('@/features/server/stores/server-store', () => {
  const getState = () => ({ servers: [mockServer] });
  return { useServersStore: Object.assign((pick: any) => pick(getState()), { getState }) };
});
jest.mock('@/features/workflow/stores/workflow-store', () => {
  const getState = () => ({ bindings: [mockBinding] });
  return { useWorkflowStore: Object.assign((pick: any) => pick(getState()), { getState }) };
});
function result(id: string, seed: number): MediaAsset {
  return {
    id,
    path: 'file:///same.jpg',
    kind: 'image',
    serverId: 's',
    workflowId: 'w',
    metadata: {
      originalUrl: 'same',
      timestamp: '2026-12-13',
      destination: 'slot',
      producedBy: { workflowBindingId: 'w', workflowAssetId: 'file', serverId: 's', workflowName: 'Cabin' },
      workflow: {
        '5': {
          id: '5',
          class_type: 'KSampler',
          inputs: {
            steps: 21,
            seed,
            api_key: 'credential-placeholder',
            reference: 'https://offline.invalid/preview?token=credential-placeholder',
            image: 'https://offline.invalid/preview?version=1',
          },
          _meta: undefined,
        },
        '30:6': { id: '30:6', class_type: 'KSampler', inputs: { seed: 0, steps: 11 }, _meta: undefined },
      },
    },
  };
}

let tree: ReactTestRenderer;
const start = jest.fn();
const restore = jest.fn();
const close = jest.fn();
const get = (name: string) => tree.root.findByType(name as any).props;
const find = (id: string) => tree.root.findByProps({ testID: id }).props;
const sheet = () => <ReuseSettings assetId="second" onRestored={restore} onStartEditing={start} onClose={close} />;
beforeEach(async () => {
  jest.clearAllMocks();
  mockAssets = [result('first', 11), result('second', 79)];
  mockBinding = { id: 'w', serverId: 's', assetId: 'file' };
  mockServer = { ...mockServer, tokenSlot: 'slot' };
  jest.mocked(getAssetWorkflow).mockImplementation(async (asset) => asset.metadata.workflow);
  await act(async () => {
    tree = create(sheet());
  });
});
afterEach(() => act(() => tree.unmount()));
test('select the second of two identical URLs and inspect each sampler, including zero, without showing credentials', () => {
  expect(getAssetWorkflow).toHaveBeenCalledWith(mockAssets[1]);
  act(() => find('reuse-node-5').onPress());
  expect(find('reuse-value-5-seed').children).toBe('79');
  expect(find('reuse-value-5-api_key').children).toBe('Private');
  expect(find('reuse-value-5-reference').children).toBe('Private');
  expect(find('reuse-value-5-image').children).toBe('Media reference');
  expect(JSON.stringify(tree.toJSON())).not.toContain('credential-placeholder');
  act(() => get('Sheet').onBack());
  act(() => find('reuse-all').onPress());
  act(() => find('reuse-node-30:6').onPress());
  expect(find('reuse-value-30:6-seed').children).toBe('0');
  act(() => get('Sheet').onBack());
  expect(get('Sheet').title).toBe('Workflow snapshot');
  act(() => get('Sheet').onBack());
  const button = find('reuse-start');
  expect(button.iconActive).toBe(false);
  act(() => {
    button.onPress();
    button.onPress();
  });
  expect(start).not.toHaveBeenCalled();
  expect(get('Sheet').open).toBe(false);
  expect(get('Sheet').instantExit).toBe(true);
  expect(find('reuse-start').iconActive).toBe(true);
  act(() => get('Sheet').onClose());
  expect(find('reuse-start').iconActive).toBe(true);
  act(() => {
    get('Sheet').onDismiss();
    get('Sheet').onDismiss();
  });
  expect(start.mock.calls).toEqual([['second']]);
  expect(close).not.toHaveBeenCalled();
});
test.each(['address', 'binding', 'removed', 'replaced'])(
  'a late dismissal with a stale %s returns to the image',
  (change) => {
    act(() => find('reuse-start').onPress());
    if (change === 'address') mockServer = { ...mockServer, tokenSlot: 'next' };
    if (change === 'binding') mockBinding = { ...mockBinding, assetId: 'next' };
    if (change === 'removed') mockAssets.pop();
    if (change === 'replaced') mockAssets[1] = result('second', 23);
    act(() => get('Sheet').onDismiss());
    expect(start).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  },
);
test('a deleted result stays unavailable even if its original address remains in another item', async () => {
  mockAssets.pop();
  await act(async () => tree.update(sheet()));
  expect(get('Notice').title).toBe('Original result unavailable');
  expect(tree.root.findAllByProps({ testID: 'reuse-start' })).toHaveLength(0);
});

test('a detached graph opens a separate confirmation, cancellation leaves Parameters, a new copy opens once after dismissal', async () => {
  mockBinding = { ...mockBinding, id: 'fresh' };
  await act(async () => tree.update(sheet()));
  expect(tree.root.findAllByProps({ testID: 'reuse-start' })).toHaveLength(0);
  act(() => find('reuse-restore').onPress());
  expect(get('Restore').assetId).toBe('second');
  act(() => get('Restore').onClose());
  expect(get('Sheet').open).toBe(true);
  expect(close).not.toHaveBeenCalled();
  act(() => find('reuse-restore').onPress());
  act(() => get('Restore').onRestored('s', 'fresh'));
  expect(restore).not.toHaveBeenCalled();
  act(() => get('Sheet').onDismiss());
  expect(restore.mock.calls).toEqual([['s', 'fresh']]);
  expect(start).not.toHaveBeenCalled();
});

test.each(['cancel', 'detached'])('the Continue icon stays at rest on %s', (mode) => {
  const button = find('reuse-start');
  if (mode === 'cancel') {
    act(() => get('Sheet').onClose());
    act(() => find('reuse-start').onPress());
  } else {
    mockServer = { ...mockServer, tokenSlot: 'another destination' };
    act(() => button.onPress());
  }
  expect(find('reuse-start').iconActive).toBe(false);
  expect(get('Sheet').open).toBe(mode === 'detached');
  expect(start).not.toHaveBeenCalled();
});

test('Edit this node pairs the inspected sampler with the saved work, not a second sampler using its URL', () => {
  const a = find('reuse-node-5'),
    b = find('reuse-node-30:6');
  expect(a.title).not.toBe(b.title);
  expect(a.idTag).toBeUndefined();
  expect(b.meta).toEqual(['Seed 0 · 11 steps']);
  act(() => b.onPress());
  act(() => find('reuse-edit-node').onPress());
  expect(start).not.toHaveBeenCalled();
  act(() => get('Sheet').onDismiss());
  expect(start.mock.calls).toEqual([['second', '30:6']]);
});

test('a recording owns the pin order, the edited rows and the bypass state at submission', async () => {
  const work = mockAssets[1];
  work.metadata.producedBy = { preparation: { pinnedIds: ['30:6'], usedIds: ['30:6', '5', 'gone'], bypassed: ['5'] } };
  await act(async () => tree.update(sheet()));
  const rows = tree.root
    .findAllByType('ItemRow' as any)
    .map((r) => r.props)
    .filter((r) => r.testID?.startsWith('reuse-node-'));
  expect(rows.map((r) => r.testID)).toEqual(['reuse-node-30:6', 'reuse-node-5']);
  expect(rows[1].meta).toEqual(['Bypassed']);
});

test('a work without a snapshot can return or show Details, never borrow the current workflow', async () => {
  mockAssets[1].metadata.workflow = undefined;
  await act(async () => {
    tree.unmount();
    tree = create(sheet());
  });
  expect(get('Empty').title).toBe('No snapshot');
  expect(tree.root.findAllByProps({ testID: 'reuse-start' })).toHaveLength(0);
  act(() => find('reuse-details').onPress());
  expect(get('Details').open).toBe(true);
  expect(get('Details').onParameters).toBeUndefined();
});
