import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { StyleSheet, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import ServerScreen from '@/app/workflow/[serverId]';
import { designTokens as t } from '@/constants/design-tokens';
import { QueueRow } from '@/features/generation/components/queue-row';
import { StudioHome } from '@/features/workflow/components/studio-home';
import { sheetStackDepth } from '@/components/ui/design-system/sheet-stack';
import { SheetHeader, SheetOption } from '@/components/ui/design-system/overlays';
import { useStudioStore } from '@/features/workflow/stores/studio-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { AddWorkflowSheet, ImportWorkflowModal } from '@/features/workflow/components/import-workflow-modal';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { saveWorkflowThumbnail } from '@/services/image-storage';
import { showToast } from '@/utils/toast';

// Use Gorhom's actual stack, modal and Portal. Simulate only the inner animation:
// an open sheet changing to index -1 calls onChange before onClose.
const mockClosing: (() => void)[] = [];
jest.mock('@/features/workflow/components/history-picker', () => ({ HistoryPicker: () => null }));
jest.mock('@gorhom/bottom-sheet/lib/commonjs/components/bottomSheet', () => ({
  __esModule: true,
  default: function SimulatedBottomSheet({ ref, onClose, onChange, onAnimate, children }: any) {
    const React = jest.requireActual('react');
    const entered = React.useRef(false);
    React.useEffect(() => {
      if (entered.current) return;
      entered.current = true;
      onAnimate(-1, 0);
      onChange(0);
    }, [onAnimate, onChange]);
    const finish = React.useCallback(() => {
      onChange(-1);
      onClose();
    }, [onChange, onClose]);
    React.useImperativeHandle(
      ref,
      () => ({
        close: () => {
          onAnimate(0, -1);
          mockClosing.push(finish);
        },
      }),
      [onAnimate, finish],
    );
    return React.createElement('Presented', { onAnimate, onClose: finish }, children);
  },
}));
jest.mock('@gorhom/bottom-sheet/lib/commonjs/components/bottomSheetHostingContainer', () => ({
  BottomSheetHostingContainer: () => null,
}));
jest.mock('@gorhom/bottom-sheet/lib/commonjs/hooks', () =>
  jest.requireActual('@gorhom/bottom-sheet/lib/commonjs/hooks/useBottomSheetModalInternal'),
);
jest.mock('@gorhom/bottom-sheet/lib/commonjs/utilities', () => ({ print: jest.fn() }));
jest.mock('@gorhom/bottom-sheet', () => ({
  BottomSheetModalProvider: jest.requireActual('@gorhom/bottom-sheet/lib/commonjs/components/bottomSheetModalProvider')
    .default,
  BottomSheetModal: jest.requireActual('@gorhom/bottom-sheet/lib/commonjs/components/bottomSheetModal').default,
  BottomSheetScrollView: 'Scroll',
}));
jest.mock('@/features/workflow/components/studio-mark', () => ({ StudioMark: 'StudioMark' }));
jest.mock('@/features/workflow/components/print-relay', () => ({
  usePrintSlot: () => ({}),
  workflowPlate: (server: string, id: string) => server + ':' + id,
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'Animated' },
  LinearTransition: { duration: jest.fn() },
  Easing: { out: jest.fn() },
  ReduceMotion: { Always: 'always', Never: 'never' },
  useSharedValue: (value: number) => ({ get: () => value, set: jest.fn() }),
  useAnimatedStyle: (read: () => unknown) => read(),
  withTiming: (value: number) => value,
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 50, bottom: 34 }) }));
let mockReduced = false;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: ({ bar, children }: any) => jest.requireActual('react').createElement('Page', null, bar, children),
  useFloatingBar: () => ({ insets: { top: 16, bottom: 0 } }),
}));
jest.mock('@/components/layout/app-bar', () => ({ AppBar: ({ rightElement }: any) => rightElement }));
jest.mock('@/components/layout/title-menu', () => ({ TitleMenu: 'TitleMenu', TitleMenuRows: 'MenuRows' }));
jest.mock('@/components/ui/design-system/pull-refresh', () => ({
  RefreshFlatList: ({ data, renderItem, ListEmptyComponent, ListHeaderComponent, ListFooterComponent }: any) => (
    <>
      {ListHeaderComponent}
      {!data.length
        ? ListEmptyComponent
        : data.map((item: any, index: number) =>
            jest.requireActual('react').cloneElement(renderItem({ item, index }), { key: item.id }),
          )}
      {ListFooterComponent}
    </>
  ),
}));
jest.mock('@/components/ui/design-system/motion', () => ({ useRowTransitions: () => ({}) }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  StatusDot: 'Dot',
  Panel: 'Panel',
  Action: () => null,
  Field: () => null,
  FieldLabel: 'FieldLabel',
  Copy: 'Copy',
  Title: () => null,
  Row: 'Row',
  ActionRow: 'Actions',
  SheetSurfaceProvider: 'Surface',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  MetaLine: 'Meta',
  ItemList: 'Items',
  ItemRow: 'Item',
  SheetLoading: 'Loading',
  ContentGroup: 'Group',
  SheetSection: 'Section',
  contentGroupRow: () => ({}),
}));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: 'CloseButton', closeButtonOutset: 6 }));
jest.mock('@/components/ui/design-system/native-menu', () => ({}));
jest.mock('@/components/ui/design-system/filter-chips', () => ({ FilterChips: 'Filters' }));
jest.mock('@/components/ui/design-system/quiet-badge', () => ({}));
jest.mock('@/components/ui/design-system/search-field', () => ({
  SearchField: 'Search',
  SearchNoMatch: 'EmptySearch',
}));
jest.mock('@/components/ui/design-system/glass', () => ({ GlassSurface: 'Glass' }));
jest.mock('@/components/ui/design-system/popover-menu', () => ({ AnchoredMenu: () => null }));
jest.mock('@/components/common/selectors/bottom-sheet/item', () => ({ getOptionSurfaceStyle: () => ({}) }));
jest.mock('@/components/ui/view', () => ({ View: 'Box' }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'Empty' }));
jest.mock('@/constants/icons', () => ({
  Clipboard: 'Icon',
  Lock: 'Icon',
  KeyRound: 'Icon',
  Copy: 'Icon',
  RotateCw: 'Icon',
  FileJson: 'Icon',
  History: 'Icon',
  ImagePlus: 'Icon',
  ChevronRight: 'Icon',
  GitBranch: 'Icon',
  ChevronDown: 'Icon',
  MoreHorizontal: 'Icon',
  Workflow: 'Icon',
  Queue: 'Icon',
  Pin: 'Icon',
  PinOff: 'Icon',
  Check: 'Icon',
  EyeOff: 'Icon',
  Pencil: 'Icon',
  MessageCircle: 'Icon',
  Trash2: 'Icon',
}));
jest.mock('@/hooks/use-floating-insets', () => ({
  indicatorInsets: () => ({}),
  useContentInsets: () => ({ top: 50, bottom: 34 }),
}));
jest.mock('@/features/server/hooks/use-server-observations', () => ({ useServerObservations: jest.fn() }));
jest.mock('@/components/self-ui/form-input/bottom-sheet-form-input', () => ({ BottomSheetFormInput: 'Input' }));
jest.mock('@/features/keys/components/key-row', () => ({ KeyRow: 'Key' }));
jest.mock('@/features/keys/components/key-sheet', () => ({ useKeySheet: () => ({ element: null }) }));
jest.mock('@/features/keys/stores/key-index-store', () => ({ useKeyEntry: () => undefined }));
jest.mock('@/features/keys/utils/describe-key', () => ({ describeKey: () => ({}) }));
jest.mock('@/features/keys/services/keys', () => ({}));
jest.mock('@/services/server-scheme', () => ({}));
jest.mock('@/features/ai-assistant/stores/chat-session-store', () => ({ useChatSessionStore: () => 0 }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Pressable' }));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  Stop: 'Stop',
  LinearGradient: 'SvgGradient',
  Rect: 'Rect',
  Circle: 'Circle',
  G: 'G',
  Path: 'Path',
}));
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'Gradient' }));
jest.mock('@/features/workflow/components/library-gate', () => ({ LibraryGate: ({ children }: any) => children }));
const mockRetry = jest.fn();
jest.mock('@/features/workflow/hooks/use-workflow-library-sync', () => ({
  useWorkflowLibrarySync: () => ({ hydrated: true, syncState: 'ready', retry: mockRetry }),
}));
jest.mock('@/features/workflow/components/edit-workflow-modal', () => ({ EditWorkflowModal: () => null }));
jest.mock('@/features/workflow/components/workflow-source-sheet', () => ({ WorkflowSourceSheet: () => null }));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ AdaptiveScrollView: 'Scroll' }));
jest.mock('@/store/install-id', () => ({ getInstallId: () => 'local', installIdReady: Promise.resolve() }));
const mockReadQueue = jest.fn(async (id: string) => ({
  queue_running: [[0, id + '-run']],
  queue_pending: [
    [1, id + '-wait1'],
    [2, id + '-wait2'],
  ],
}));
jest.mock('@/features/generation/context/generation-context', () => {
  const React = jest.requireActual('react');
  const Source = React.createContext(null);
  return {
    GenerationProvider: ({ serverId, children }: any) => React.createElement(Source, { value: serverId }, children),
    useGenerationActions: () => {
      const id = React.useContext(Source);
      return React.useMemo(() => ({ getQueue: () => mockReadQueue(id) }), [id]);
    },
    useGenerationStatus: () => ({ status: 'idle' }),
    useGenerationProgress: () => ({}),
    useGenerationQueue: () => ({ queueRemaining: 3 }),
  };
});
let mockPending = 0;
jest.mock('@/features/generation/stores/pending-jobs-store', () => ({
  usePendingJobsStore: (select: any) =>
    select({
      jobs: Array.from({ length: mockPending }, (_, i) => ({
        serverId: 'A',
        promptId: 'local-' + i,
        workflowId: 'wf',
        queuedAt: i,
      })),
    }),
}));
jest.mock('@/features/gallery/stores/media-store', () => ({ useMediaStore: () => [] }));
jest.mock('@/features/server/services/server-metrics', () => ({}));
jest.mock('@/features/server/stores/server-store', () => {
  const state = { servers: ['A', 'B'].map((id) => ({ id, name: id, status: 'online', host: 'test', port: 1234 })) };
  return { useServersStore: Object.assign((select: any) => select(state), { getState: () => state }) };
});
jest.mock('@/utils/uuid', () => {
  let seq = 0;
  return { generateUUID: () => 'id-' + ++seq };
});
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), info: jest.fn() } }));
jest.mock('@/features/workflow/services/pick-workflow-image', () => ({
  pickWorkflowImage: async () => 'file:///test.png',
}));
jest.mock('@/services/image-storage', () => ({ saveWorkflowThumbnail: jest.fn() }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation(() => ({ text: async () => '{"2":{"class_type":"LoraLoader","inputs":{}}}' })),
}));
const mockNavigate = jest.fn();
const mockPush = jest.fn();
let mockServerId = 'A';
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => ({ serverId: mockServerId }),
  useRouter: () => ({ navigate: mockNavigate, push: mockPush }),
}));

let tree: ReactTestRenderer;
const page = (inRun = false) => (
  <BottomSheetModalProvider>
    <View style={{ display: inRun ? 'none' : 'flex' }}>
      <ServerScreen />
    </View>
  </BottomSheetModalProvider>
);
const state = useWorkflowStore.getState;
const modal = () => tree.root.findByType(ImportWorkflowModal);
const source = () => tree.root.findAllByProps({ accessibilityLabel: 'Choose JSON file' }).length > 0;
const presented = () => tree.root.findByType('Presented' as any);
const open = (button: 'top' | 'bottom') => {
  const entry = tree.root
    .findAllByType(Action)
    .find(({ props }) =>
      button === 'top' ? props.testID === 'studio-add-workflow' : props.testID === 'server-add-workflow',
    )!;
  act(() => entry.props.onPress());
  act(() => {
    jest.advanceTimersByTime(32);
  });
};
async function readFile(name: string) {
  const filename = name + '.json';
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///' + filename, name: filename, lastModified: 1, size: 1 }],
  });
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Choose JSON file' }).props.onPress());
  expect(tree.root.findByType(Field).props.value).toBe(name);
}
const commitButton = () =>
  tree.root.findAllByType(Action).find(({ props }) => props.children === 'Add workflow' && !props.testID)!.props
    .onPress;
async function submit() {
  const save = commitButton();
  await act(async () => {
    await Promise.all([save(), save()]);
  });
}
beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockReduced = false;
  mockPending = 0;
  mockServerId = 'A';
  mockClosing.length = 0;
  await useWorkflowStore.persist.rehydrate();
  await useStudioStore.persist.rehydrate();
  useStudioStore.setState({ selectedId: 'A', pinned: [], recent: {} });
  useWorkflowStore.setState({ workflow: [], assets: [], bindings: [], hiddenServerWorkflows: {} });
  act(() => {
    tree = create(page());
  });
});
afterEach(() => {
  act(() => tree.unmount());
  jest.useRealTimers();
});

it.each([false, true])('opens again after a file import (manual Run round trip: %s)', async (visitRun) => {
  const original = modal();
  open('bottom');
  expect(source()).toBe(true);
  await readFile('Harbour');
  const beforeSave = presented().props.onClose;
  await submit();
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockClosing).toHaveLength(1);
  const finish = mockClosing.shift()!;
  expect(finish).not.toBe(presented().props.onClose);
  expect(showToast.success).not.toHaveBeenCalled();
  act(() => finish());
  expect(state().workflow.map((w) => w.name)).toEqual(['Harbour']);
  expect(tree.root.findAllByType('Presented' as any)).toHaveLength(0);
  if (visitRun) {
    const { id } = state().workflow[0];
    act(() => tree.root.findByProps({ testID: 'workflow-card-' + id }).props.onPress());
    expect(mockNavigate).toHaveBeenCalledWith('/workflow/A/run/' + id);
    act(() => tree.update(page(true)));
    act(() => tree.update(page()));
  }
  expect(modal()).toBe(original);
  // Studio keeps the top plus in populated libraries. The larger CTA belongs to the empty state.
  open('top');
  expect(source()).toBe(true);
  act(() => {
    beforeSave();
    finish();
  });
  expect(source()).toBe(true);
  expect(showToast.success).toHaveBeenCalledTimes(1);
  expect(showToast.success).toHaveBeenCalledWith('Workflow added');
  act(() => presented().props.onClose());
  expect(modal().props.isOpen).toBe(false);
  expect(state().workflow).toHaveLength(1);
});

it('keeps the imported workflow if its cover fails and reports that particular outcome only once', async () => {
  jest.mocked(saveWorkflowThumbnail).mockRejectedValueOnce(new Error('no storage'));
  open('bottom');
  await readFile('Cabin');
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Add cover' }).props.onPress());
  await submit();
  expect(saveWorkflowThumbnail).toHaveBeenCalledTimes(1);
  expect(mockClosing).toHaveLength(1);
  const finish = mockClosing.shift()!;
  act(() => {
    finish();
    finish();
  });
  expect(showToast.info).toHaveBeenCalledWith('Workflow added', 'Preview image could not be saved.');
  expect(showToast.info).toHaveBeenCalledTimes(1);
  expect(showToast.success).not.toHaveBeenCalled();
  expect(state().workflow.map((w) => [w.serverId, w.name, w.thumbnail])).toEqual([['A', 'Cabin', undefined]]);
  open('top');
  expect(source()).toBe(true);
});

it('can cancel the file picker, cancel the sheet and reopen after a failed save', async () => {
  open('bottom');
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({ canceled: true, assets: null });
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Choose JSON file' }).props.onPress());
  expect(source()).toBe(true);
  act(() => presented().props.onClose());
  open('bottom');
  await readFile('Harbour');
  act(() => tree.root.findByType(Field).props.onChange('Edited name'));
  const original = state().saveImports;
  useWorkflowStore.setState({
    saveImports: () => {
      throw new Error('write failed');
    },
  });
  try {
    await submit();
    expect(tree.root.findByProps({ title: 'Could not add workflow' })).toBeDefined();
    expect(tree.root.findByType(Field).props.value).toBe('Edited name');
    expect(state().workflow).toHaveLength(0);
    expect(mockClosing).toHaveLength(0);
  } finally {
    useWorkflowStore.setState({ saveImports: original });
  }
  expect(showToast.success).not.toHaveBeenCalled();
  await submit();
  act(() => mockClosing.shift()!());
  expect(state().workflow.map((w) => w.name)).toEqual(['Edited name']);
  open('top');
  await readFile('Cabin');
  await submit();
  act(() => mockClosing.shift()!());
  expect(state().workflow.map((w) => w.name)).toEqual(['Edited name', 'Cabin']);
  expect(showToast.success).toHaveBeenCalledTimes(2);
  open('top');
  expect(source()).toBe(true);
});

it('does not carry an open picker or its late file into another connection on the same route', async () => {
  open('bottom');
  let resolve!: (result: DocumentPicker.DocumentPickerResult) => void;
  jest.mocked(DocumentPicker.getDocumentAsync).mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  let read!: Promise<void>;
  act(() => {
    read = tree.root.findByProps({ accessibilityLabel: 'Choose JSON file' }).props.onPress();
  });
  const previous = presented().props.onClose;
  mockServerId = 'B';
  act(() => tree.update(page()));
  expect(modal().props.isOpen).toBe(false);
  open('bottom');
  await act(async () => {
    resolve({ canceled: false, assets: [{ uri: 'file:///old.json', name: 'old.json', lastModified: 1, size: 1 }] });
    await read;
    previous();
  });
  expect(source()).toBe(true);
  expect(state().workflow).toHaveLength(0);
  await readFile('Cabin');
  await submit();
  act(() => mockClosing.shift()!());
  expect(state().workflow.map((w) => [w.serverId, w.name])).toEqual([['B', 'Cabin']]);
  mockServerId = 'A';
  act(() => tree.update(page()));
  expect(modal().props.isOpen).toBe(false);
});

it('finishes once if native dismissal has already started while the preview is being copied', async () => {
  let reject!: (error: Error) => void;
  jest.mocked(saveWorkflowThumbnail).mockReturnValueOnce(
    new Promise((_, fail) => {
      reject = fail;
    }),
  );
  open('bottom');
  await readFile('Harbour');
  await act(async () => tree.root.findByProps({ accessibilityLabel: 'Add cover' }).props.onPress());
  const finish = presented().props.onClose;
  const commit = commitButton();
  let pending!: Promise<void>;
  act(() => {
    pending = commit();
  });
  expect(state().workflow).toHaveLength(1);
  act(() => finish());
  await act(async () => {
    reject(new Error('no storage'));
    await pending;
  });
  expect(modal().props.isOpen).toBe(false);
  expect(showToast.info).toHaveBeenCalledTimes(1);
  open('top');
  expect(source()).toBe(true);
});

it('restores the reviewed draft for retry if the whole save rejects after native dismissal', async () => {
  let reject!: (error: Error) => void;
  const onAdd = jest
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise((_, fail) => {
          reject = fail;
        }),
    )
    .mockResolvedValue(undefined);
  const onClose = jest.fn();
  act(() =>
    tree.update(
      <BottomSheetModalProvider>
        <AddWorkflowSheet isOpen onClose={onClose} onAdd={onAdd} onAddFromHistory={jest.fn()} />
      </BottomSheetModalProvider>,
    ),
  );
  act(() => {
    jest.advanceTimersByTime(32);
  });
  await readFile('Harbour');
  act(() => tree.root.findByType(Field).props.onChange('Revised'));
  const finish = presented().props.onClose;
  let pending!: Promise<void>;
  act(() => {
    pending = commitButton()();
  });
  act(() => finish());
  expect(tree.root.findAllByType('Presented' as any)).toHaveLength(0);
  await act(async () => {
    reject(new Error('not saved'));
    await pending;
  });
  act(() => {
    jest.advanceTimersByTime(32);
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(showToast.success).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ title: 'Could not add workflow' })).toBeDefined();
  expect(tree.root.findByType(Field).props.value).toBe('Revised');
  act(() => finish());
  await submit();
  expect(onAdd).toHaveBeenCalledTimes(2);
  expect(onAdd.mock.calls[1][0]).toEqual(onAdd.mock.calls[0][0]);
  act(() => mockClosing.shift()!());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(showToast.success).toHaveBeenCalledTimes(1);
});

const press = (testID: string) => {
  act(() => tree.root.findByProps({ testID }).props.onPress());
  act(() => {
    jest.advanceTimersByTime(32);
  });
};
const pickAction = (label: string) => {
  const button = tree.root.findAllByType(SheetOption).find((item) => item.props.label === label)!;
  act(() => button.props.onPress());
  expect(mockClosing).toHaveLength(1);
  const finish = mockClosing.shift()!;
  act(() => {
    finish();
    finish();
  });
};

it('keeps a single import target and no idle search in an empty library; adds the tools after import', async () => {
  const headings = () => tree.root.findAllByProps({ accessibilityRole: 'header' }).map((title) => title.props.children);
  const commands = () =>
    tree.root
      .findAllByType(Action)
      .flatMap(({ props }) =>
        props.label === 'Add workflow' || props.children === 'Add workflow' ? [props.testID] : [],
      );
  const connection = tree.root.findByProps({ testID: 'server-title-menu' });
  expect(connection.parent!.props.style.paddingBottom).toBeGreaterThanOrEqual(t.layout.related);
  expect(connection.props.style.minHeight).toBeGreaterThanOrEqual(t.height.touch);
  expect(commands()).toEqual(['server-add-workflow']);
  expect(headings()).toEqual(['No workflows yet']);
  expect(tree.root.findAllByProps({ testID: 'workflow-search' })).toHaveLength(0);
  open('bottom');
  await readFile('Cabin');
  await submit();
  act(() => mockClosing.shift()!());
  expect(commands()).toEqual(['studio-add-workflow']);
  expect(headings()).toEqual(['Workflows']);
  expect(tree.root.findByProps({ accessibilityRole: 'header' }).props.size).toBe('heading');
  const row = 'workflow-card-' + state().workflow[0].id;
  expect(tree.root.findByProps({ testID: row }).props.accessibilityLabel).toBe('Open Cabin');
  expect(tree.root.findAllByType('SvgGradient' as any).length).toBeGreaterThan(0);
  expect(tree.root.findAllByType('Gradient' as any).length).toBeGreaterThan(0);
  press('workflow-search');
  const target = pressLayer(row);
  expect(StyleSheet.flatten(target.props.style)).toMatchObject({ minHeight: 74, paddingHorizontal: t.layout.related });
  act(() => target.props.onPressIn());
  expect(StyleSheet.flatten(wash(row).props.style)).toMatchObject({
    top: t.layout.label,
    bottom: t.layout.label,
    borderRadius: t.radius.control,
  });
  act(() => target.props.onPressOut());
  expect(mockNavigate).not.toHaveBeenCalled();
  // A list refresh may remove the last row while a filter is active. Cancel must still be available.
  act(() => {
    useWorkflowStore.setState({ workflow: [] });
  });
  expect(tree.root.findByType('Search' as any)).toBeDefined();
  const cancel = tree.root.findAllByType(Action).find(({ props }) => props.children === 'Cancel')!;
  act(() => cancel.props.onPress());
  expect(tree.root.findAllByType('Search' as any)).toHaveLength(0);
  expect(commands()).toEqual(['server-add-workflow']);
});

it('keeps the offline retry, queue and hidden items reachable without offering search on an empty list', () => {
  const servers = useServersStore.getState().servers;
  const original = servers[0];
  try {
    servers[0] = { ...original, status: 'offline' };
    mockPending = 2;
    act(() => {
      useWorkflowStore.setState({ hiddenServerWorkflows: { A: ['Cabin.json'] } });
      tree.update(page());
    });
    const actions = () => tree.root.findAllByType(Action).map(({ props }) => props);
    const choose = (label: string) => {
      const action = actions().find(
        ({ children }) => (Array.isArray(children) ? children.join('') : children) === label,
      );
      if (!action) throw new Error('Missing action ' + label);
      act(() => action.onPress());
    };
    expect(tree.root.findByProps({ testID: 'server-queue' }).props.accessibilityLabel).toBe('Queue, 2');
    expect(tree.root.findAllByProps({ testID: 'workflow-search' })).toHaveLength(0);
    expect(tree.root.findByProps({ testID: 'workflows-offline' })).toBeDefined();
    choose('Retry');
    expect(mockRetry).toHaveBeenCalledTimes(1);
    choose('Hidden workflows (1)');
    expect(actions().some((a) => a.label === 'Show Cabin.json')).toBe(true);
    choose('Done');
    expect(tree.root.findByProps({ testID: 'server-add-workflow' })).toBeDefined();
  } finally {
    servers[0] = original;
  }
});

const pressLayer = (testID: string) => tree.root.findByProps({ testID }).findByType('Pressable' as any);
const wash = (testID: string) => pressLayer(testID).findByProps({ testID: 'press-wash' });

it.each([false, true])(
  'pads both ends of the selected wash and leaves the adjacent menu independent (reduced %s)',
  (reduced) => {
    mockReduced = reduced;
    press('server-title-menu');
    const row = pressLayer('server-row-A');
    const style = StyleSheet.flatten(row.props.style);
    expect(row.props.accessibilityState.selected).toBe(true);
    expect(style.paddingHorizontal).toBeGreaterThanOrEqual(t.layout.related);
    expect(style.minHeight).toBeGreaterThanOrEqual(t.height.touch);
    const wrapper = tree.root.findByProps({ testID: 'server-row-A' }).parent!;
    expect(wrapper.props.style.marginHorizontal + style.paddingHorizontal).toBe(0);
    expect(wrapper.props.style.gap).toBeGreaterThanOrEqual(t.layout.related);
    expect(wrapper.findByProps({ testID: 'server-actions-A' }).parent).toBe(wrapper);
    act(() => row.props.onPressIn());
    const held = wash('server-row-A').props;
    expect(StyleSheet.flatten(held.style)).toMatchObject({
      borderRadius: t.radius.control,
      top: t.layout.label,
      bottom: t.layout.label,
    });
    expect(held.pointerEvents).toBe('none');
    expect(held.animate.opacity).toBe(t.opacity.pressWash);
    expect(row.findAllByProps({ testID: 'server-actions-A' })).toHaveLength(0);
    act(() => row.props.onPressOut());
    const released = wash('server-row-A').props;
    expect(StyleSheet.flatten(row.props.style)).toEqual(style);
    expect(released.animate.opacity).toBe(0);
    expect(released.transition.duration).toBe(reduced ? 0 : t.motion.fast);
    expect(mockClosing).toHaveLength(0);
    expect(tree.root.findAllByProps({ title: 'Edit connection', open: true })).toHaveLength(0);
    press('server-actions-B');
    expect(tree.root.findAllByType(SheetOption).map((x) => x.props.label)).toContain('Edit connection');
    expect(tree.root.findAllByProps({ title: 'Edit connection', open: true })).toHaveLength(0);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(useStudioStore.getState().selectedId).toBe('A');
  },
);

it('finds a long duplicate by address and long presses it without switching or opening its menu', () => {
  const servers = useServersStore.getState().servers;
  const original = servers.slice();
  try {
    const name = 'North · Retouch & Archive Studio 4090';
    servers[0] = { ...servers[0], name };
    servers[1] = { ...servers[1], name, host: 'second.test' };
    for (const id of ['C', 'D', 'E']) servers.push({ ...servers[0], id, name: id });
    press('server-title-menu');
    act(() => tree.root.findByType('Search' as any).props.onChange('Second.test'));
    expect(tree.root.findAllByProps({ testID: 'server-row-A' })).toHaveLength(0);
    const row = pressLayer('server-row-B');
    expect(row.props.accessibilityLabel).toBe('Open ' + name + ', second.test:1234');
    expect(row.props.accessibilityState.selected).toBe(false);
    act(() => row.props.onPressIn());
    expect(wash('server-row-B').props.animate.opacity).toBe(t.opacity.pressWash);
    act(() => row.props.onLongPress());
    act(() => row.props.onPressOut());
    act(() => {
      jest.advanceTimersByTime(32);
    });
    expect(tree.root.findByProps({ testID: 'connection-host' }).props.value).toBe('second.test:1234');
    expect(mockClosing).toHaveLength(0);
    expect(tree.root.findAllByType(SheetOption).map((entry) => entry.props.label)).toEqual(['Remove connection']);
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(useStudioStore.getState().selectedId).toBe('A');
  } finally {
    servers.splice(0, servers.length, ...original);
  }
});

it('opens Settings and Gallery from the connected header, then switches libraries after dismissing the chooser', () => {
  press('studio-settings');
  press('studio-gallery');
  expect(mockPush.mock.calls).toEqual([['/settings'], ['/gallery']]);
  press('server-title-menu');
  expect(tree.root.findByProps({ testID: 'server-row-A' }).props.accessibilityState.selected).toBe(true);
  press('server-row-B');
  expect(useStudioStore.getState().selectedId).toBe('A');
  expect(mockNavigate).not.toHaveBeenCalled();
  const finish = mockClosing.shift()!;
  act(() => {
    finish();
    finish();
  });
  expect(useStudioStore.getState().selectedId).toBe('B');
  expect(mockNavigate.mock.calls).toEqual([['/']]);
});

it('disambiguates duplicate names and endpoints, then declines a selection whose destination changed during dismissal', () => {
  const servers = useServersStore.getState().servers;
  const original = servers[1];
  try {
    servers[1] = { ...original, name: servers[0].name };
    press('server-title-menu');
    const labels = servers.map((s) => tree.root.findByProps({ testID: 'server-row-' + s.id }).props.accessibilityLabel);
    expect(new Set(labels).size).toBe(2);
    expect(labels[1]).toContain('test:1234');
    press('server-row-B');
    servers[1] = { ...servers[1], tokenSlot: 'new-destination' };
    act(() => mockClosing.shift()!());
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(useStudioStore.getState().selectedId).toBe('A');
  } finally {
    servers[1] = original;
  }
});

it('filters imported records, pins and unpins the exact workflow and sends its real id to the assistant', async () => {
  open('bottom');
  await readFile('Cabin');
  await submit();
  act(() => mockClosing.shift()!());
  const id = state().workflow[0].id;
  press('workflow-search');
  act(() => tree.root.findByType('Search' as any).props.onChange('CABin'));
  act(() => tree.root.findByType('Filters' as any).props.onChange('server'));
  expect(tree.root.findAllByProps({ testID: 'workflow-card-' + id })).toHaveLength(0);
  act(() => tree.root.findByType('Filters' as any).props.onChange('imported'));
  press('workflow-actions-' + id);
  pickAction('Pin workflow');
  expect(useStudioStore.getState().pinned).toEqual([id]);
  act(() => tree.root.findByProps({ testID: 'workflow-card-' + id }).props.onLongPress());
  act(() => {
    jest.advanceTimersByTime(32);
  });
  pickAction('Unpin workflow');
  expect(useStudioStore.getState().pinned).toEqual([]);
  press('workflow-actions-' + id);
  pickAction('Ask assistant');
  expect(mockPush.mock.calls).toEqual([
    [{ pathname: '/workflow/[serverId]/run/[workflowId]', params: { serverId: 'A', workflowId: id, ask: '1' } }],
  ]);
  expect(useStudioStore.getState().recent).toEqual({ A: id });
});

it('keeps scrollable rows above the home indicator without adding its inset twice at the end', () => {
  const viewport = tree.root.findByProps({ testID: 'studio-workflows' });
  expect(viewport.props.style.paddingBottom).toBe(34);
  expect(viewport.findByProps({ testID: 'server-workflow-list' }).props.contentContainerStyle.paddingBottom).toBe(
    t.layout.inset,
  );
});

const topSheet = () => tree.root.findAllByType('Presented' as any).at(-1)!;
const closeTop = () => act(() => topSheet().props.onClose());
const expectStack = (...titles: string[]) => {
  expect(tree.root.findAllByType(SheetHeader).map(({ props }) => props.title)).toEqual(titles);
  expect(sheetStackDepth()).toBe(titles.length);
  const layers = tree.root.findAllByType('Animated' as any).filter(({ props }) => props.importantForAccessibility);
  expect(layers.map(({ props }) => [props.pointerEvents, props.accessibilityElementsHidden])).toEqual(
    titles.map((_, index) => (index === titles.length - 1 ? ['box-none', false] : ['none', true])),
  );
  expect(useStudioStore.getState().selectedId).toBe('A');
};
const openQueue = async (id: string) => {
  press('server-actions-' + id);
  pickAction('Queue');
  await act(async () => {
    jest.advanceTimersByTime(32);
  });
};
const finishClosing = () => act(() => mockClosing.splice(0).forEach((finish) => finish()));

it('keeps Connections underneath each requested queue, then leaves one layer at a time', async () => {
  act(() =>
    tree.update(
      <BottomSheetModalProvider>
        <StudioHome />
      </BottomSheetModalProvider>,
    ),
  );
  press('server-title-menu');
  const chooser = presented();
  for (const id of ['B', 'A', 'B']) {
    await openQueue(id);
    const queue = topSheet();
    expect(queue.findByType(SheetHeader).props.title).toBe('Queue · ' + id);
    expect(queue.findAllByType(QueueRow).map(({ props }) => props.detail)).toEqual([
      'Running · Read only',
      'Queued · Read only',
      'Queued · Read only',
    ]);
    expect(queue.findAllByType(QueueRow).map(({ props }) => props.promptId)).toEqual([
      id + '-run',
      id + '-wait1',
      id + '-wait2',
    ]);
    // A switch would now minimize Connections and unmount its queue without a second tap.
    finishClosing();
    expectStack('Connections', 'Queue · ' + id);
    closeTop();
    expectStack('Connections');
    expect(presented()).toBe(chooser);
    expect(pressLayer('server-row-A').props.accessibilityState.selected).toBe(true);
  }
  closeTop();
  expectStack();
  expect(mockReadQueue.mock.calls).toEqual([['B'], ['A'], ['B']]);
  expect(mockNavigate).not.toHaveBeenCalled();
  expect(mockPush).not.toHaveBeenCalled();
});

it.each([
  ['A', 'late'],
  ['B', 'late'],
  ['B', 'batched'],
])('keeps the new queue for %s when the previous swipe finishes %s', async (next, order) => {
  press('server-title-menu');
  await openQueue('B');
  const departing = topSheet().props;
  act(() => departing.onAnimate(0, -1));
  expect(sheetStackDepth()).toBe(1);
  press('server-actions-' + next);
  act(() => tree.root.findByProps({ label: 'Queue' }).props.onPress());
  act(() => {
    if (order === 'batched') departing.onClose();
    mockClosing.shift()!();
  });
  await act(async () => {
    jest.advanceTimersByTime(32);
  });
  if (order === 'late') act(() => departing.onClose());
  finishClosing();
  expectStack('Connections', 'Queue · ' + next);
  expect(topSheet().findAllByType(QueueRow)[0].props.promptId).toBe(next + '-run');
  expect(mockReadQueue.mock.calls).toEqual([['B'], [next]]);
  closeTop();
  expectStack('Connections');
});

it('skips a queue whose destination changed while the menu was closing', () => {
  const servers = useServersStore.getState().servers;
  const office = servers[1];
  try {
    press('server-title-menu');
    press('server-actions-B');
    act(() => tree.root.findByProps({ label: 'Queue' }).props.onPress());
    servers[1] = { ...office, tokenSlot: 'other' };
    finishClosing();
    act(() => {
      jest.advanceTimersByTime(32);
    });
    expectStack('Connections');
    expect(mockReadQueue).not.toHaveBeenCalled();
  } finally {
    servers[1] = office;
  }
});

it('opens the workflow library queue directly and closes it back to the page', async () => {
  mockPending = 1;
  act(() => tree.update(page()));
  await act(async () => {
    tree.root.findByProps({ testID: 'server-queue' }).props.onPress();
  });
  act(() => {
    jest.advanceTimersByTime(32);
  });
  expectStack('Queue · A');
  expect(mockReadQueue.mock.calls).toEqual([['A']]);
  closeTop();
  expectStack();
});

it('keeps the chooser through cancelled add, rename and removal actions', () => {
  press('server-title-menu');
  const chooser = presented();
  press('servers-add');
  expectStack('Connections', 'Add connection');
  closeTop();
  expect(presented()).toBe(chooser);
  press('server-actions-B');
  pickAction('Edit connection');
  act(() => {
    jest.advanceTimersByTime(32);
  });
  const name = () => tree.root.findByProps({ testID: 'connection-name' }).props;
  expect(name().value).toBe('B');
  act(() => name().onChangeText('Office draft'));
  act(() => topSheet().findByProps({ testID: 'sheet-close' }).props.onPress());
  act(() => {
    jest.advanceTimersByTime(32);
  });
  expectStack('Connections', 'Edit connection', 'Discard changes?');
  closeTop();
  expect(name().value).toBe('Office draft');
  act(() => name().onChangeText('B'));
  closeTop();
  expect(presented()).toBe(chooser);
  press('server-actions-B');
  pickAction('Remove connection');
  act(() => {
    jest.advanceTimersByTime(32);
  });
  expectStack('Connections', 'Remove B?');
  closeTop();
  expect(presented()).toBe(chooser);
  expect(mockClosing).toHaveLength(0);
  expect(pressLayer('server-row-A').props.accessibilityState.selected).toBe(true);
  expect(pressLayer('server-row-B').props.accessibilityState.selected).toBe(false);
  expect(useServersStore.getState().servers.map((s) => s.name)).toEqual(['A', 'B']);
});

it('defers promoting a tapped workflow to the lead card until the shelf is covered or focused again', () => {
  const { useFocusEffect } = jest.requireMock<{ useFocusEffect: jest.Mock }>('expo-router');
  const graph = { '1': { id: '1', inputs: {}, class_type: 'KSampler', _meta: { title: 'KSampler' } } };
  act(() => {
    state().addWorkflow({ serverId: 'A', name: 'Harbour', addMethod: 'file', data: graph });
    state().addWorkflow({ serverId: 'A', name: 'Untitled', addMethod: 'file', data: graph });
  });
  const [first, second] = state().workflow;
  act(() => {
    useStudioStore.getState().opened('A', first.id);
    tree.update(page());
  });
  const focus = useFocusEffect.mock.calls.at(-1)?.[0] as () => (() => void) | undefined;
  let blur: (() => void) | undefined;
  act(() => {
    blur = focus();
  });
  const lead = (id: string) =>
    tree.root
      .findAllByProps({ testID: 'workflow-card-' + id })
      .some(({ props }) => String(props.accessibilityLabel).includes('Last opened'));
  expect(lead(second.id)).toBe(false);
  press('workflow-card-' + second.id);
  expect(mockNavigate).toHaveBeenLastCalledWith(`/workflow/A/run/${second.id}`);
  expect(useStudioStore.getState().recent).toEqual({ A: second.id });
  // Time alone before blur must never reorder the visible shelf on a slow device.
  act(() => {
    jest.advanceTimersByTime(500);
  });
  expect(lead(second.id)).toBe(false);
  // Once blurred and covered (two frames after blur), the hidden shelf promotes the opened card.
  act(() => {
    blur?.();
  });
  expect(lead(second.id)).toBe(false);
  act(() => {
    jest.advanceTimersByTime(40);
  });
  expect(lead(second.id)).toBe(true);
  // Immediate return (focus before the post-blur frames fire) also promotes for the returning landing.
  act(() => {
    blur = (useFocusEffect.mock.calls.at(-1)?.[0] as () => (() => void) | undefined)();
  });
  press('workflow-card-' + first.id);
  act(() => {
    blur?.();
    (useFocusEffect.mock.calls.at(-1)?.[0] as () => (() => void) | undefined)();
  });
  expect(lead(first.id)).toBe(true);
});
