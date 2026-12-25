import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ReuseSettings } from '@/features/generation/components/reuse-settings';
import { RestoreWorkflow, DuplicateWorkflow } from '@/features/workflow/components/restore-workflow';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useStudioStore } from '@/features/workflow/stores/studio-store';
import { useLibraryRead } from '@/features/workflow/stores/library-storage';
import { getAssetWorkflow, type MediaAsset } from '@/features/gallery/stores/media-store';
import type { Server } from '@/features/server/types';
import { showToast } from '@/utils/toast';

jest.mock('@/features/workflow/components/history-picker', () => ({ HistoryPicker: () => null }));
jest.mock('@/utils/uuid', () => {
  let count = 0;
  return { generateUUID: () => 'local-' + ++count };
});
jest.mock('@/features/gallery/components/media-viewer/viewer-details', () => ({ ViewerDetailsSheet: () => null }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/services/image-storage', () => ({ saveWorkflowThumbnail: async () => ({ path: 'file:///copied.png' }) }));
jest.mock('@/features/workflow/services/pick-workflow-image', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Panel: 'Panel',
  Field: 'Field',
  Row: 'Row',
  Copy: 'Copy',
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/search-field', () => ({}));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: 'Sheet',
  SheetActions: 'SheetActions',
  SheetOption: 'SheetOption',
  useDiscardGuard: (_dirty: boolean, request: () => void) => ({ request, asking: false, confirm: null }),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ContentGroup: 'Group',
  SheetSection: 'Section',
  ItemList: 'List',
  ItemRow: 'Item',
  SheetLoading: 'Loading',
}));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/common/selectors/bottom-sheet/item', () => ({}));
jest.mock('@/constants/icons', () => ({
  Workflow: 'Workflow',
  ChevronDown: 'ChevronDown',
  ChevronRight: 'ChevronRight',
  Server: 'Server',
  ImagePlus: 'AddImage',
}));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: jest.fn() }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), info: jest.fn() } }));
let mockAssets: MediaAsset[];
let mockServers: Server[];
jest.mock('@/features/gallery/stores/media-store', () => {
  const getState = () => ({ assets: mockAssets });
  return {
    getAssetWorkflow: jest.fn(),
    useMediaStore: Object.assign((select: any) => select(getState()), { getState }),
  };
});
jest.mock('@/features/server/stores/server-store', () => {
  const getState = () => ({ servers: mockServers });
  return { useServersStore: Object.assign((select: any) => select(getState()), { getState }) };
});

let tree: ReactTestRenderer;
const graph = (seed: number) => ({ '5': { id: '5', class_type: 'KSampler', inputs: { seed }, _meta: undefined } });
const restored = jest.fn();
const closed = jest.fn();
const library = () => useWorkflowStore.getState();
const props = (name: string) =>
  name === 'Action'
    ? tree.root.findAllByType('Action' as any).find(({ props }) => !props.testID)!.props
    : tree.root.findByType(name as any).props;
const review = () => <RestoreWorkflow assetId="second" onRestored={restored} onClose={closed} />;
const mount = async () =>
  act(async () => {
    tree = create(review());
  });
beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([useStudioStore.persist.rehydrate(), useWorkflowStore.persist.rehydrate()]);
  useLibraryRead.setState({ connections: 'ready', preferences: 'ready', workflows: 'ready' });
  useStudioStore.getState().select('b');
  mockServers = ['a', 'b'].map((id) => ({
    id,
    host: id + '.example',
    port: 443,
    useSSL: 'Always',
    status: 'offline',
    name: 'Studio',
  }));
  mockAssets = ['first', 'second'].map((id, index) => ({
    id,
    serverId: 'old',
    workflowId: 'removed',
    kind: 'image',
    path: 'same.png',
    metadata: {
      timestamp: '2026',
      originalUrl: 'same.png',
      producedBy: { workflowName: 'Cabin' },
      workflow: graph(index + 9),
    },
  }));
  jest.mocked(getAssetWorkflow).mockImplementation(async (asset) => asset.metadata.workflow);
  useWorkflowStore.setState({ workflow: [], assets: [], bindings: [] });
  library().addWorkflow({ serverId: 'b', name: 'Cabin', addMethod: 'file', data: graph(11) });
});
afterEach(() => act(() => tree?.unmount()));
test('a detached output is copied only after explicit review, with one handoff after the pushed sheet closes', async () => {
  await mount();
  expect(props('Sheet')).toMatchObject({ title: 'Restore workflow', stackBehavior: 'push', open: true });
  expect(tree.root.findAllByType('Copy' as any).map((node) => node.props.children)).toEqual(
    expect.arrayContaining(['Studio', 'https://b.example:443']),
  );
  expect(props('Field').value).toBe('Cabin copy');
  expect(props('Action').children).toBe('Restore here');
  expect(library().workflow).toHaveLength(1);
  const dismiss = props('Sheet').onDismiss;
  act(() => props('Field').onChange(' Cabin '));
  await act(async () => props('Action').onPress());
  expect(props('Field').error).toBeTruthy();
  expect(library().workflow).toHaveLength(1);
  act(() => props('Field').onChange(' My cabin '));
  const press = props('Action').onPress;
  await act(async () => {
    await Promise.all([press(), press()]);
  });
  const [original, copy] = library().workflow;
  expect(library().workflow).toHaveLength(2);
  expect(original.data['5'].inputs.seed).toBe(11);
  expect(copy).toMatchObject({ name: 'My cabin', serverId: 'b', addMethod: 'restored' });
  expect(copy.data['5'].inputs.seed).toBe(10);
  expect(copy.data['5'].inputs).not.toBe(mockAssets[1].metadata.workflow?.['5'].inputs);
  expect(restored).not.toHaveBeenCalled();
  act(() => {
    dismiss();
    dismiss();
  });
  expect(closed).not.toHaveBeenCalled();
  expect(restored.mock.calls).toEqual([['b', copy.id]]);
  expect(showToast.success).toHaveBeenCalledTimes(1);
});
test('cancel returns to Parameters without adding or opening anything', async () => {
  await mount();
  act(() => props('Sheet').onClose());
  expect(props('Sheet').open).toBe(false);
  expect(closed).not.toHaveBeenCalled();
  act(() => props('Sheet').onDismiss());
  expect(closed).toHaveBeenCalledTimes(1);
  expect(restored).not.toHaveBeenCalled();
  expect(library().workflow).toHaveLength(1);
});
test.each(['connection', 'address', 'slot', 'deleted', 'source replacement', 'unreadable storage'])(
  'an old button cannot restore after a change to %s',
  async (kind) => {
    await mount();
    const press = props('Action').onPress;
    await act(async () => {
      if (kind === 'connection') useStudioStore.getState().select('a');
      if (kind === 'address') mockServers[1] = { ...mockServers[1], host: 'elsewhere' };
      if (kind === 'slot') mockServers[1] = { ...mockServers[1], tokenSlot: 'moved-back' };
      if (kind === 'deleted') mockServers.pop();
      if (kind === 'source replacement') mockAssets[1] = { ...mockAssets[1] };
      if (kind === 'unreadable storage') useLibraryRead.setState({ workflows: 'failed' });
      await press();
    });
    expect(library().workflow).toHaveLength(1);
    expect(restored).not.toHaveBeenCalled();
  },
);
test('no destination or snapshot never offers Restore here', async () => {
  mockServers = [];
  await mount();
  expect(props('Action').children).toBe('Cancel');
  expect(props('Notice').children).toContain('connection');
});
test('local duplicate keeps an independent graph and no server sync metadata', async () => {
  const record = library().workflow[0];
  await act(async () => {
    tree = create(<DuplicateWorkflow record={record} onClose={closed} />);
  });
  expect(props('Field').value).toBe('Cabin copy');
  await act(async () => props('Action').onPress());
  const copy = library().workflow[1];
  expect(copy.data).toEqual(record.data);
  expect(copy.data['5'].inputs).not.toBe(record.data['5'].inputs);
  expect(copy.serverSync).toBeUndefined();
});

test.each(['cancel', 'confirm'])(
  'Parameters → Restore workflow → %s keeps the two sheet lifetimes separate',
  async (decision) => {
    const start = jest.fn();
    await act(async () => {
      tree = create(<ReuseSettings assetId="second" onClose={closed} onStartEditing={start} onRestored={restored} />);
    });
    const sheet = (title: string) => tree.root.findByProps({ title }).props;
    const choose = (label: string) =>
      tree.root.findAllByType('Action' as any).find((x) => x.props.children === label)!.props;
    await act(async () => choose('Restore workflow').onPress());
    expect(sheet('Restore workflow').open).toBe(true);
    expect(library().workflow).toHaveLength(1);
    const dismiss = sheet('Restore workflow').onDismiss;
    if (decision === 'confirm') await act(async () => choose('Restore here').onPress());
    else act(() => sheet('Restore workflow').onClose());
    act(() => dismiss());
    expect(closed).not.toHaveBeenCalled();
    expect(restored).not.toHaveBeenCalled();
    if (decision === 'cancel') {
      expect(library().workflow).toHaveLength(1);
      expect(sheet('Parameters').open).toBe(true);
      act(() => sheet('Parameters').onClose());
    }
    act(() => sheet('Parameters').onDismiss());
    expect(start).not.toHaveBeenCalled();
    if (decision === 'cancel') {
      expect(closed).toHaveBeenCalledTimes(1);
      expect(restored).not.toHaveBeenCalled();
    } else {
      expect(library().workflow).toHaveLength(2);
      expect(restored.mock.calls).toEqual([['b', library().workflow[1].id]]);
      expect(library().workflow[1].data['5'].inputs.seed).toBe(10);
    }
  },
);

test.each([true, false])(
  'waits for the exact library write; failed restoration can retry once (early dismissal %s)',
  async (early) => {
    await mount();
    act(() => props('Field').onChange('Blue hour'));
    const dismiss = props('Sheet').onDismiss;
    let fail!: (reason: Error) => void;
    jest.mocked(AsyncStorage.setItem).mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    let first!: Promise<void>;
    act(() => {
      first = props('Action').onPress();
    });
    expect(props('Sheet').open).toBe(true);
    expect(props('Action').loading).toBe(true);
    if (early) act(() => dismiss());
    expect(restored).not.toHaveBeenCalled();
    expect(showToast.success).not.toHaveBeenCalled();
    await act(async () => {
      fail(new Error('disk'));
      await first;
    });
    expect(library().workflow.map((w) => w.name)).toEqual(['Cabin']);
    expect(props('Field').value).toBe('Blue hour');
    expect(props('Sheet').open).toBe(true);
    expect(props('Notice').title).toBe('Could not restore workflow');
    expect(restored).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    expect(showToast.success).not.toHaveBeenCalled();
    const press = props('Action').onPress;
    await act(async () => {
      await Promise.all([press(), press()]);
    });
    expect(restored).not.toHaveBeenCalled();
    act(() => props('Sheet').onDismiss());
    const stored = JSON.parse((await AsyncStorage.getItem('cp-workflows-v2'))!);
    expect(stored.state.assets.map((a: { name: string }) => a.name)).toEqual(['Cabin', 'Blue hour']);
    expect(stored.state.bindings).toHaveLength(2);
    expect(restored.mock.calls).toEqual([['b', stored.state.bindings[1].id]]);
    expect(showToast.success).toHaveBeenCalledTimes(1);
  },
);
test('a late success waits for both the snapshot write and native close', async () => {
  await mount();
  let write!: () => void;
  const set = jest.mocked(AsyncStorage.setItem);
  const original = set.getMockImplementation()!;
  set.mockImplementationOnce(
    (key, value) =>
      new Promise<void>((resolve, reject) => {
        write = () => {
          void original(key, value).then(resolve, reject);
        };
      }),
  );
  let task!: Promise<void>;
  act(() => {
    task = props('Action').onPress();
  });
  act(() => props('Sheet').onDismiss());
  expect(restored).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(showToast.success).not.toHaveBeenCalled();
  await act(async () => {
    write();
    await task;
  });
  expect(restored.mock.calls).toEqual([['b', library().workflow[1].id]]);
  expect(showToast.success).toHaveBeenCalledTimes(1);
});

test('an explicit same-name destination switch changes only the copy, preserves a typed name and rejects stale taps', async () => {
  await mount();
  const previous = props('Action').onPress;
  act(() => props('Field').onChange('My edited name'));
  act(() => tree.root.findByProps({ testID: 'restore-destination' }).props.onPress());
  const selected = tree.root
    .findAllByType('SheetOption' as any)
    .find((item) => item.props.description === 'https://a.example:443');
  act(() => selected!.props.onPress());
  expect(props('Field').value).toBe('My edited name');
  await act(async () => previous());
  expect(library().workflow).toHaveLength(1);
  await act(async () => props('Action').onPress());
  const copy = library().workflow[1];
  expect(copy).toMatchObject({ name: 'My edited name', serverId: 'a', thumbnail: 'file:///copied.png' });
  expect(useStudioStore.getState().selectedId).toBe('b');
  act(() => props('Sheet').onDismiss());
  expect(restored.mock.calls).toEqual([['a', copy.id]]);
});
