import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ConnectionsSheet } from '@/features/server/components/connections-sheet';
import { StudioHome } from '@/features/workflow/components/studio-home';
import { WorkflowLibrary } from '@/features/workflow/components/workflow-library';
import { StudioWelcome } from '@/features/workflow/components/studio-welcome';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useStudioStore } from '@/features/workflow/stores/studio-store';
import { useLibraryRead } from '@/features/workflow/stores/library-storage';

jest.mock('@/features/server/components/connections-sheet', () => ({ ConnectionsSheet: () => null }));
jest.mock('@/features/server/components/add-server-modal', () => ({ AddServerModal: () => null }));
jest.mock('@/features/server/utils/server-sync', () => ({}));
jest.mock('@/features/workflow/components/workflow-library', () => ({ WorkflowLibrary: () => null }));
jest.mock('@/features/workflow/components/studio-welcome', () => ({ StudioWelcome: () => null }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  Action: 'Action',
  useDesign: () => ({}),
}));
jest.mock('@/features/workflow/components/studio-mark', () => ({ StudioMark: 'Logo' }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0, bottom: 0 }),
}));

const wrapped = (state: unknown) => JSON.stringify({ state, version: 0 });
const servers = ['one', 'two'].map((id) => ({ id, name: 'Studio', host: 'studio.local', port: 8188, useSSL: 'Auto' }));
const original = wrapped({ servers });
const workflows = wrapped({ assets: [], bindings: [] });
const prefs = wrapped({ selectedId: 'two', pinned: ['w1'], recent: { two: 'w1' } });
const restore = () =>
  Promise.all([
    useServersStore.persist.rehydrate(),
    useWorkflowStore.persist.rehydrate(),
    useStudioStore.persist.rehydrate(),
  ]);
let tree: ReactTestRenderer;
const mount = () =>
  act(() => {
    tree = create(<StudioHome />);
  });
beforeEach(async () => {
  await AsyncStorage.multiSet([
    ['servers-storage', original],
    ['studio-preferences', prefs],
    ['cp-workflows-v2', workflows],
  ]);
  await restore();
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
});
it.each(['servers-storage', 'cp-workflows-v2', 'studio-preferences'])(
  'offers retry on a failed %s read and never writes an empty default',
  async (key) => {
    const saved = await AsyncStorage.getItem(key);
    const store =
      key === 'servers-storage' ? useServersStore : key === 'cp-workflows-v2' ? useWorkflowStore : useStudioStore;
    jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('io'));
    await store.persist.rehydrate();
    mount();
    expect(tree.root.findAllByType(StudioWelcome)).toHaveLength(0);
    expect(tree.root.findAllByType(WorkflowLibrary)).toHaveLength(0);
    // A background update in an unavailable store must leave the existing library untouched.
    if (key === 'servers-storage') useServersStore.setState({ servers: [] });
    if (key === 'cp-workflows-v2') useWorkflowStore.setState({ lastServerSync: { unexpected: 'test' } });
    if (key === 'studio-preferences') useStudioStore.getState().select('one');
    expect(await AsyncStorage.getItem(key)).toBe(saved);
    await act(async () => tree.root.findByProps({ testID: 'studio-retry-read' }).props.onPress());
    expect(tree.root.findByType(WorkflowLibrary).props.serverId).toBe('two');
    expect(await AsyncStorage.getItem('servers-storage')).toEqual(original);
    expect(useLibraryRead.getState()).toEqual({ connections: 'ready', workflows: 'ready', preferences: 'ready' });
  },
);
it.each(['{', wrapped({ selectedId: 11, recent: 'x', pinned: 'x', select: 'broken' })])(
  'ignores damaged preferences without ever clearing the saved connections',
  async (value) => {
    await AsyncStorage.setItem('studio-preferences', value);
    await restore();
    mount();
    expect(tree.root.findByType(WorkflowLibrary).props.serverId).toBe('one');
    expect(useStudioStore.getState()).toMatchObject({ pinned: [], recent: {} });
    act(() => {
      useStudioStore.getState().select('two');
    });
    expect(tree.root.findByType(WorkflowLibrary).props.serverId).toBe('two');
    expect(await AsyncStorage.getItem('servers-storage')).toEqual(original);
  },
);
it.each(['{', wrapped({}), wrapped({ servers: false })])(
  'never treats a damaged connection library as a fresh install',
  async (value) => {
    await AsyncStorage.setItem('servers-storage', value);
    await restore();
    mount();
    expect(tree.root.findByProps({ testID: 'studio-retry-read' })).toBeDefined();
    expect(tree.root.findAllByType(StudioWelcome)).toHaveLength(0);
    useServersStore.setState({ servers: [] });
    expect(await AsyncStorage.getItem('servers-storage')).toEqual(value);
  },
);
it('uses a valid fallback when a selected connection is removed, then offers setup only after removing the last', () => {
  mount();
  expect(tree.root.findByType(WorkflowLibrary).props.serverId).toBe('two');
  act(() => {
    useServersStore.setState((s) => ({ servers: s.servers.slice(0, 1) }));
  });
  expect(tree.root.findByType(WorkflowLibrary).props.serverId).toBe('one');
  act(() => {
    useServersStore.setState({ servers: [] });
  });
  expect(tree.root.findAllByType(StudioWelcome)).toHaveLength(1);
});

it('keeps the same switcher open when its selected connection disappears and returns to the original library', () => {
  mount();
  const sheet = tree.root.findByType(ConnectionsSheet);
  act(() => tree.root.findByType(WorkflowLibrary).props.onSwitch());
  expect(sheet.props.open).toBe(true);
  act(() => {
    useServersStore.setState((s) => ({ servers: s.servers.filter((item) => item.id !== 'two') }));
  });
  expect(tree.root.findByType(ConnectionsSheet)).toBe(sheet);
  expect(sheet.props.open).toBe(true);
  expect(tree.root.findByType(WorkflowLibrary).props.serverId).toBe('one');
  act(() => sheet.props.onClose());
  expect(sheet.props.open).toBe(false);
});
