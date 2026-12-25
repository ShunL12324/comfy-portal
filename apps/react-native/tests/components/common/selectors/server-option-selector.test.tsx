import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { TextInput, DeviceEventEmitter, ScrollView } from 'react-native';
import { SamplerSelector } from '@/components/common/selectors/sampler';
import { SchedulerSelector } from '@/components/common/selectors/scheduler';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { clearNodeSchemaCache } from '@/services/node-schema';
import { OptionalModelSelector } from '@/features/comfy-node/components/node/types/minimax-h3-easy/optional-model-selector';
import { ModelSelector } from '@/components/common/selectors/model';
import { SearchableBottomSheet } from '@/components/common/selectors/bottom-sheet';
import { ThemedBottomSheetModal } from '@/components/self-ui/themed-bottom-sheet-modal';
import { AdaptiveFlatList } from '@/components/self-ui/adaptive-sheet-components';
import { SearchNoMatch } from '@/components/ui/design-system/search-field';
import { PressSurface } from '@/components/ui/design-system/press-surface';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34 }) }));
const mockPresent = jest.fn();
const mockClose = jest.fn();
const mockSnap = jest.fn();
const mockScroll = jest.fn();

jest.mock('@/components/self-ui/themed-bottom-sheet-modal', () => {
  const { forwardRef, useImperativeHandle } = jest.requireActual('react');
  return {
    ThemedBottomSheetModal: forwardRef(function MockModal({ children }: any, ref: unknown) {
      useImperativeHandle(ref, () => ({ present: mockPresent, close: mockClose, snapToIndex: mockSnap }));
      return children;
    }),
  };
});
jest.mock('@/components/self-ui/adaptive-sheet-components', () => {
  const { forwardRef, useImperativeHandle, createElement } = jest.requireActual('react');
  return {
    AdaptiveFlatList: forwardRef(function MockList({ data, renderItem, ListEmptyComponent }: any, ref: unknown) {
      useImperativeHandle(ref, () => ({ scrollToOffset: mockScroll }));
      return data.length
        ? data.map((item: any) => createElement('Row', { key: item.value }, renderItem({ item })))
        : ListEmptyComponent;
    }),
  };
});
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: jest.requireActual('zustand').create(() => ({ servers: [] })),
}));
jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Press' }));
jest.mock('@/services/node-schema', () => ({ clearNodeSchemaCache: jest.fn() }));
jest.mock('@/hooks/use-node-schema', () => ({ useNodeSchema: () => null }));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/components/ui/input', () => ({
  Input: 'Input',
  InputField: jest.requireActual('react-native').TextInput,
  InputSlot: 'InputSlot',
}));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/hstack', () => ({ HStack: 'HStack' }));
jest.mock('@/components/ui/vstack', () => ({ VStack: 'VStack' }));
// The selector test owns the list and input, not the async AppState accessibility subscription.
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => false }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet', SheetHeader: 'SheetHeader' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  Row: 'Row',
  StateIcon: 'StateIcon',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'EmptyState' }));
jest.mock('@/constants/icons', () => ({
  ChevronDown: 'ChevronDown',
  Search: 'Search',
  CircleX: 'CircleX',
  Check: 'Check',
  X: 'X',
}));
jest.mock('react-native-reanimated', () => {
  const builder: any = {
    duration: () => builder,
    easing: () => builder,
    reduceMotion: (motion: string) => ({ motion }),
  };
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    useReducedMotion: () => false,
    Easing: { bezier: () => (x: number) => x },
    FadeInRight: builder,
    FadeOutRight: builder,
    LinearTransition: builder,
    ReduceMotion: { Never: 'never' },
  };
});

let tree: ReactTestRenderer;
const modal = () => tree.root.findByType(ThemedBottomSheetModal);
const input = () => tree.root.findByType(TextInput);
const choices = () =>
  tree.root.findByType(AdaptiveFlatList).props.data.map((option: { value: string }) => option.value);
const trigger = () => tree.root.findAllByType(PressSurface)[0];
const search = (query: string) => act(() => input().props.onChangeText(query));
function open(element: React.ReactElement) {
  act(() => {
    tree = create(element);
  });
  expect(tree.root.findAllByType(ThemedBottomSheetModal)).toHaveLength(0);
  act(() => trigger().props.onPress());
}
const remote: Server = {
  id: 'remote',
  name: 'Studio',
  status: 'online',
  host: 'a.invalid',
  port: 8188,
  useSSL: 'Auto',
  models: ['Portrait.safetensors', 'Portrait.ckpt'].map((name) => ({ name, type: 'checkpoints', hasPreview: false })),
};
const syncModels = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  syncModels.mockReset();
  useServersStore.setState({ servers: [remote], syncModels });
});
afterEach(() => act(() => tree.unmount()));

it.each([
  { Picker: SamplerSelector, title: 'Sampler', fallback: 'euler' },
  { Picker: SchedulerSelector, title: 'Scheduler', fallback: 'karras' },
])('uses only the $title server choices once known, leaving a missing value intact', ({ Picker, title, fallback }) => {
  const change = jest.fn();
  const render = (options?: string[]) => <Picker value="saved_custom" options={options} onChange={change} />;
  open(render());
  expect(choices()).toContain(fallback);
  expect(trigger().props.accessibilityLabel).toBe(`${title}: saved_custom`);
  expect(input().props.accessibilityLabel).toBe(`Search ${title.toLowerCase()}s`);
  search('new');
  act(() => tree.update(render([])));
  expect(choices()).toEqual([]);
  expect(JSON.stringify(tree.toJSON())).toContain('This server offers no');
  expect(trigger().props.accessibilityLabel).toContain('saved_custom. Unavailable on this server');
  act(() => tree.update(render(['new_Z', 'other', 'new_A', 'new_Z'])));
  expect(input().props.value).toBe('new');
  expect(choices()).toEqual(['new_Z', 'new_A']);
  expect(change).not.toHaveBeenCalled();
  act(() => tree.root.findByProps({ testID: 'selector-option-new_A' }).props.onPress());
  expect(change).toHaveBeenCalledTimes(1);
  expect(change).toHaveBeenCalledWith('new_A');
  expect(mockClose).toHaveBeenCalledTimes(1);
});

it('keeps the focused Sampler input and detent while only the result list returns to its start', () => {
  open(<SamplerSelector value="euler" options={['euler', 'heun', 'euler_ancestral']} onChange={jest.fn()} />);
  const original = input();
  const snapPoints = modal().props.snapPoints;
  const h = jest.requireActual('react-native').Dimensions.get('window').height;
  expect(snapPoints).toEqual([Math.min(h * 0.87, h - 59 - 6)]);
  expect(modal().props.enableDynamicSizing).toBe(false);
  act(() => original.props.onFocus());
  for (const query of ['e', 'eu', 'eul', ' EUL ', '输入中']) {
    search(query);
    expect(input()).toBe(original);
    expect(input().props.value).toBe(query);
    expect(input().props.selection).toBeUndefined();
    expect(modal().props.snapPoints).toBe(snapPoints);
    expect(mockScroll).toHaveBeenLastCalledWith({ offset: 0, animated: false });
    if (query === ' EUL ') expect(choices()).toEqual(['euler', 'euler_ancestral']);
  }
  expect(choices()).toEqual([]);
  expect(mockSnap).not.toHaveBeenCalled();
  act(() => DeviceEventEmitter.emit('keyboardWillHide', {}));
  expect(mockSnap).toHaveBeenCalledTimes(1);
  expect(mockSnap).toHaveBeenCalledWith(0);
  expect(input()).toBe(original);
  expect(input().props.value).toBe('输入中');
  expect(modal().props.snapPoints).toBe(snapPoints);
  act(() => tree.root.findByType(SearchNoMatch).props.onClear());
  expect(input()).toBe(original);
  expect(input().props.value).toBe('');
  expect(choices()).toEqual(['euler', 'heun', 'euler_ancestral']);
  expect(mockScroll).toHaveBeenCalledTimes(6);
  expect(mockSnap).toHaveBeenCalledTimes(1);
  expect(mockPresent).toHaveBeenCalledTimes(1);
});

it('leaves the scrolled node page mounted and untouched when filtering and selecting a sampler', () => {
  const change = jest.fn();
  open(
    <ScrollView contentOffset={{ x: 0, y: 205 }}>
      <SamplerSelector value="heun" options={['heun', 'euler', 'euler_ancestral']} onChange={change} />
    </ScrollView>,
  );
  const page = tree.root.findByType(ScrollView);
  const scrollPage = jest.spyOn(page.instance, 'scrollTo');
  const results = tree.root.findByType(AdaptiveFlatList);
  for (const query of ['e', 'eu', 'eul']) {
    search(query);
    expect(tree.root.findByType(AdaptiveFlatList)).toBe(results);
    expect(mockScroll).toHaveBeenLastCalledWith({ offset: 0, animated: false });
  }
  act(() => tree.root.findByProps({ testID: 'selector-option-euler' }).props.onPress());
  act(() => modal().props.onDismiss());
  expect(change).toHaveBeenCalledWith('euler');
  expect(tree.root.findAllByType(ThemedBottomSheetModal)).toHaveLength(0);
  expect(tree.root.findByType(ScrollView)).toBe(page);
  expect(page.props.contentOffset).toEqual({ x: 0, y: 205 });
  expect(scrollPage).not.toHaveBeenCalled();
  expect(mockScroll).toHaveBeenCalledTimes(3);
});

it('finds a Checkpoint by its full filename even if the visible labels match', () => {
  open(<ModelSelector serverId="remote" value="Portrait.ckpt" onChange={jest.fn()} />);
  const original = input();
  expect(original.props.accessibilityLabel).toBe('Search checkpoints');
  for (const query of ['Por', 'Portrait.', 'Portrait.CKPT']) search(query);
  expect(input()).toBe(original);
  expect(choices()).toEqual(['Portrait.ckpt']);
  expect(mockPresent).toHaveBeenCalledTimes(1);
  expect(mockSnap).not.toHaveBeenCalled();
});

it('rejects a late close after reopening, then a real downward dismissal closes just once', () => {
  const onClose = jest.fn();
  const picker = (isVisible: boolean) => (
    <SearchableBottomSheet isVisible={isVisible} onClose={onClose} onSelect={jest.fn()} options={[]} title="Sampler" />
  );
  act(() => {
    tree = create(picker(true));
  });
  const original = input();
  act(() => tree.update(picker(false)));
  const stale = modal().props.onDismiss;
  act(() => tree.update(picker(true)));
  search('eu');
  act(() => stale());
  search('eul');
  expect(input()).toBe(original);
  expect(input().props.value).toBe('eul');
  expect(onClose).not.toHaveBeenCalled();
  const current = modal().props.onDismiss;
  act(() => {
    modal().props.onAnimate(0, -1);
    DeviceEventEmitter.emit('keyboardWillHide', {});
    current();
    current();
    tree.update(picker(false));
  });
  expect(mockSnap).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByType(ThemedBottomSheetModal)).toHaveLength(0);
});

it.each(['success', 'failure'])('isolates refresh on an open sheet when A returns a late %s', async (result) => {
  let endA!: () => void;
  let failB!: () => void;
  const a = jest.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        endA = () => (result === 'success' ? resolve() : reject(new Error('Old server')));
      }),
  );
  const b = jest
    .fn<Promise<void>, []>()
    .mockImplementationOnce(
      () =>
        new Promise<void>((_resolve, reject) => {
          failB = () => reject(new Error('Refresh failed'));
        }),
    )
    .mockResolvedValueOnce(undefined);
  const render = (owner: string) => (
    <SearchableBottomSheet
      isVisible
      title="Server images"
      options={[{ value: owner, label: 'sample' }]}
      onSelect={jest.fn()}
      onClose={jest.fn()}
      showRefreshButton
      refreshScope={owner === 'A' ? a : b}
      onRefresh={owner === 'A' ? a : b}
    />
  );
  const action = () => tree.root.findAll((item) => !!item.props.trailing)[0].props.trailing.props;
  const press = () =>
    act(() => {
      void action().onPress();
    });
  act(() => {
    tree = create(render('A'));
  });
  const first = input();
  act(() => first.props.onFocus());
  search('sam');
  const stable = () => {
    expect(input()).toBe(first);
    expect(input().props.value).toBe('sam');
    expect(mockPresent).toHaveBeenCalledTimes(1);
    expect(mockClose).not.toHaveBeenCalled();
  };
  press();
  expect(a).toHaveBeenCalledTimes(1);
  expect(action().loading).toBe(true);
  act(() => tree.update(render('B')));
  stable();
  expect(action().loading).toBe(false);
  press();
  expect(b).toHaveBeenCalledTimes(1);
  await act(async () => endA());
  expect(action().loading).toBe(true);
  expect(action().label).toBe('Refresh options');
  expect(tree.root.findAllByProps({ accessibilityRole: 'alert' })).toHaveLength(0);
  press();
  expect(b).toHaveBeenCalledTimes(1);
  await act(async () => failB());
  expect(action().loading).toBe(false);
  expect(action().label).toBe('Refresh options');
  expect(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children).toBe('Refresh failed');
  stable();
  await act(async () => {
    await action().onPress();
  });
  expect(b).toHaveBeenCalledTimes(2);
  expect(action().label).toBe('Options refreshed');
  expect(tree.root.findAllByProps({ accessibilityRole: 'alert' })).toHaveLength(0);
  stable();
});

describe.each([
  ['ordinary', ModelSelector],
  ['optional MiniMax', OptionalModelSelector],
] as const)('%s model refresh', (_label, Picker) => {
  const change = jest.fn();
  const openModels = (servers: Server[]) => {
    useServersStore.setState({ servers });
    act(() => {
      tree = create(<Picker serverId="remote" type="checkpoints" value="" onChange={change} />);
    });
    const trigger = tree.root.findByProps({ accessibilityRole: 'button' });
    act(() => trigger.props.onPress());
  };
  const action = () => tree.root.findAll((item) => !!item.props.trailing)[0].props.trailing.props;
  const press = () =>
    act(async () => {
      await action().onPress();
    });
  const alerts = () => tree.root.findAllByProps({ accessibilityRole: 'alert' });

  it('opens file details separately and waits for Use model before picking a file', () => {
    openModels([remote]);
    change.mockClear();
    const preview = () =>
      tree.root.findAll((item) => String(item.props.accessibilityLabel).startsWith('Preview Portrait'))[0];
    act(() => preview().props.onPress());
    const sheet = () => tree.root.findAll((item) => String(item.type) === 'Sheet')[0];
    expect(sheet().props.title).toBe('Portrait.safetensors');
    act(() => sheet().props.onClose());
    act(() => sheet().props.onDismiss());
    expect(change).not.toHaveBeenCalled();
    act(() => preview().props.onPress());
    act(() => tree.root.findByProps({ children: 'Use model' }).props.onPress());
    act(() => sheet().props.onDismiss());
    expect(change.mock.calls).toEqual([['Portrait.safetensors']]);
  });

  it('does not claim a refresh without a connection', async () => {
    openModels([]);
    await press();
    expect(syncModels).not.toHaveBeenCalled();
    expect(action().label).toBe('Refresh options');
    expect(alerts()[0].props.children).toMatch(/Server unavailable/);
  });

  it('uses the folder result, keeps the previous list on failure and retries without a timestamp dependency', async () => {
    syncModels
      .mockImplementationOnce(async () => {
        // Another directory has advanced the shared last-sync timestamp.
        useServersStore.setState({ servers: [{ ...remote, lastModelSync: 44 }] });
        return false;
      })
      .mockResolvedValueOnce(true);
    openModels([remote]);
    const previous = choices();
    expect(previous).toEqual([...(_label === 'ordinary' ? [] : ['None']), 'Portrait.safetensors', 'Portrait.ckpt']);
    await press();
    expect(choices()).toEqual(previous);
    expect(action().label).toBe('Refresh options');
    expect(alerts()[0].props.children).toMatch(/refresh models/);
    expect(clearNodeSchemaCache).not.toHaveBeenCalled();
    await press();
    expect(syncModels).toHaveBeenLastCalledWith('remote', { folders: ['checkpoints'], refreshPreviews: true });
    expect(clearNodeSchemaCache).toHaveBeenCalledTimes(1);
    expect(action().label).toBe('Options refreshed');
    expect(alerts()).toHaveLength(0);
  });

  it('drops A rows and callbacks when moved; A cannot unlock or invalidate B after a late success', async () => {
    let endA!: (result: boolean) => void;
    let endB!: (result: boolean) => void;
    syncModels
      .mockImplementationOnce(
        () =>
          new Promise((finish) => {
            endA = finish;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((finish) => {
            endB = finish;
          }),
      );
    openModels([remote]);
    const original = input();
    act(() => original.props.onFocus());
    search('Por');
    const stale = tree.root.findByType(SearchableBottomSheet).props.onSelect;
    act(() => {
      void action().onPress();
    });
    act(() => {
      useServersStore.setState({
        servers: [
          {
            ...remote,
            host: 'b.invalid',
            tokenSlot: 'b',
            models: [{ type: 'checkpoints', name: 'PortraitB.ckpt', hasPreview: false }],
          },
        ],
      });
    });
    expect(choices()).toEqual(['PortraitB.ckpt']);
    expect(input()).toBe(original);
    expect(input().props.value).toBe('Por');
    act(() => stale('Portrait.ckpt'));
    expect(change).not.toHaveBeenCalled();
    expect(action().loading).toBe(false);
    act(() => {
      void action().onPress();
    });
    await act(async () => endA(true));
    expect(action().loading).toBe(true);
    expect(clearNodeSchemaCache).not.toHaveBeenCalled();
    await act(async () => endB(true));
    expect(action().label).toBe('Options refreshed');
    expect(clearNodeSchemaCache).toHaveBeenCalledTimes(1);
  });
});
