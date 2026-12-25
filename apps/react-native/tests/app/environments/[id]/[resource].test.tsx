import { pauseEnvironmentWrite } from '../../../support/environment-write';
import * as DocumentPicker from 'expo-document-picker';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import EnvironmentResources from '@/app/environments/[id]/[resource]';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { SearchField } from '@/components/ui/design-system/search-field';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { AddWorkflowSheet } from '@/features/workflow/components/import-workflow-modal';
import { showToast } from '@/utils/toast';

jest.mock('expo-router/react-navigation', () => ({ useNavigation: () => ({ isFocused: () => true }) }));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'env', resource: 'workflows' }) }));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'GestureRoot' }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'Safe', SafeAreaView: 'SafeView' }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: 'BottomSheets' }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => true }));
jest.mock('@/hooks/use-device-layout', () => ({ usePageGutter: () => 21 }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Surface' }));
jest.mock('@/features/workflow/components/workflow-print', () => ({ WorkflowPrint: () => null }));
jest.mock('@/features/server/stores/server-store', () => ({}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: {
    FlatList: ({ data, ListEmptyComponent, ListFooterComponent }: any) => (
      <>
        {!data.length && ListEmptyComponent}
        {ListFooterComponent}
      </>
    ),
  },
}));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: () => null }));
jest.mock('@/features/cloud/components/environment-menu', () => ({}));
jest.mock('@/features/cloud/components/environment-row', () => ({
  grouped: (_key: string, rows: unknown[]) => rows.map((item) => ({ item })),
}));
jest.mock('@/components/ui/design-system/use-undo', () => ({ useUndo: () => ({}) }));
jest.mock('@/components/ui/design-system/undo-bar', () => ({ UndoBar: () => null }));
jest.mock('@/components/layout/app-bar', () => ({
  AppBar: ({ rightElement, bottomElement }: any) => (
    <>
      {rightElement}
      {bottomElement}
    </>
  ),
}));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: ({ bar, children }: any) => (
    <>
      {bar}
      {children}
    </>
  ),
  useFloatingBar: () => ({ insets: { top: 11, bottom: 0 } }),
}));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: ({ action }: any) => action ?? null }));
jest.mock('@/components/ui/design-system/filter-chips', () => ({ FilterChips: () => null }));
jest.mock('@/components/ui/design-system/motion', () => ({ useRowTransitions: () => ({}) }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  Field: () => null,
  Row: ({ children }: any) => children,
  Copy: () => null,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children, footer }: any) => (
    <>
      {children}
      {footer}
    </>
  ),
  SheetActions: ({ children }: any) => children,
  SheetOption: () => null,
  useDiscardGuard: (_dirty: boolean, close: () => void) => ({ request: close, asking: false, confirm: null }),
}));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/common/selectors/bottom-sheet/item', () => ({ getOptionSurfaceStyle: () => ({}) }));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchField: () => null, SearchNoMatch: () => null }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  SheetLoading: () => null,
  ContentGroup: ({ children }: any) => children,
  SheetSection: () => null,
}));
jest.mock('@/constants/icons', () => ({
  Workflow: 'Graph',
  ChevronDown: 'Down',
  ChevronRight: 'Next',
  Info: 'Info',
  Check: () => null,
  ImagePlus: () => null,
  X: () => null,
}));
jest.mock('@/features/cloud/components/add-resource-sheet', () => ({ AddResourceSheet: () => null }));
jest.mock('@/features/cloud/components/environment-resource-sheet', () => ({ EnvironmentResourceSheet: () => null }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation(() => ({ text: async () => JSON.stringify(mockPortrait.data) })),
}));
jest.mock('expo-clipboard', () => ({}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: any) =>
    select({
      assets: mockHistory,
    }),
}));
jest.mock('@/services/image-storage', () => ({}));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn() } }));
jest.mock('@/hooks/use-floating-insets', () => ({ indicatorInsets: () => ({}) }));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'env' }));

const store = useEnvironmentStore.getState;
const mockPortrait = {
  name: 'Portrait',
  data: { '1': { id: '1', class_type: 'Example', _meta: undefined, inputs: { seed: 12, link: ['2', 0] } } },
};
const mockHistory = [
  { ...mockPortrait, id: 'a' },
  { ...mockPortrait, id: 'b' },
];
let tree: ReactTestRenderer;
const sheet = () => tree.root.findByType(AddWorkflowSheet).props;
const open = () => {
  expect(sheet().isOpen).toBe(false);
  const button = tree.root.findAllByType(Action).find((node) => node.props.testID === 'environment-add-resource')!;
  expect(button.props.children).toBe('Add workflow');
  act(() => button.props.onPress());
  expect(sheet().isOpen).toBe(true);
};

beforeEach(async () => {
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({ environments: [] });
  await store().addEnvironment({ name: 'Studio', description: '', models: [], extensions: [], workflows: [] });
  act(() => {
    tree = create(<EnvironmentResources />);
  });
});
afterEach(() => act(() => tree.unmount()));

it('accepts file and history additions on consecutive openings and keeps same-named graphs independent', async () => {
  open();
  expect(sheet()).toMatchObject({ destination: 'Studio', environment: true });
  const option = (label: string) => tree.root.findAllByType(SheetOption).find((node) => node.props.label === label)!;
  const submit = async () => {
    const button =
      tree.root.findAllByType(Action).find((n) => n.props.testID === 'history-add') ??
      tree.root.findByType(Sheet).findByType(Action);
    await act(async () => button.props.onPress());
    const sheet = tree.root.findByType(Sheet);
    expect(sheet.props.open).toBe(false);
    act(() => sheet.props.onDismiss());
  };
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///Portrait.json', name: 'Portrait.json', size: 100, lastModified: 1 }],
  });
  await act(async () => option('From a file').props.onPress());
  expect(tree.root.findByType(Field).props.value).toBe('Portrait');
  await submit();
  act(() => tree.root.findByType(SearchField).props.onChange('other'));
  open();
  act(() => option('From history').props.onPress());
  const rows = tree.root.findAll((node) => node.props.accessibilityRole === 'checkbox' && !!node.props.onPress, {
    deep: false,
  });
  expect(rows).toHaveLength(2);
  rows.forEach((row) => act(() => row.props.onPress()));
  await submit();
  expect(sheet().isOpen).toBe(false);
  expect(tree.root.findByType(SearchField).props.value).toBe('');
  const workflows = store().getEnvironment('env')!.workflows;
  expect(workflows.map((item) => item.name)).toEqual(['Portrait', 'Portrait copy', 'Portrait copy 2']);
  expect(workflows.map(({ source }) => source)).toEqual(['file', 'history', 'history']);
  expect(workflows[0].data['1'].inputs).not.toBe(mockPortrait.data['1'].inputs);
  expect(workflows[1].data['1'].inputs.link).not.toBe(workflows[2].data['1'].inputs.link);
  open();
  act(() => tree.root.findByType(Sheet).props.onClose());
  expect(store().getEnvironment('env')!.workflows).toBe(workflows);
});

it('keeps a concurrent Agent addition and rejects a late file read after deletion', async () => {
  open();
  const { onAdd } = sheet();
  await act(async () => {
    await store().updateEnvironment('env', { workflows: [{ ...mockPortrait, name: 'Agent' }] });
  });
  await act(async () => onAdd(mockPortrait));
  expect(
    store()
      .getEnvironment('env')!
      .workflows.map(({ name }) => name),
  ).toEqual(['Agent', 'Portrait']);
  await act(async () => {
    await store().removeEnvironment('env');
  });
  await expect(onAdd(mockPortrait)).rejects.toThrow('deleted');
  expect(store().environments).toHaveLength(0);
});

it.each(['file', 'history'])(
  'returns this %s write to the import sheet, preserving its draft or selection across a rejected save',
  async (source) => {
    open();
    const selected = [
      { ...mockPortrait, id: 'first' },
      { ...mockPortrait, id: 'second' },
    ];
    const draft = { ...mockPortrait, name: 'Cabin draft', method: 'file' };
    const input = JSON.stringify({ selected, draft });
    const submit = () => (source === 'file' ? sheet().onAdd(draft) : sheet().onAddFromHistory(selected));
    const disk = pauseEnvironmentWrite();
    let saving!: Promise<void>;
    let confirmed = false;
    act(() => {
      saving = submit().then(() => {
        confirmed = true;
      });
    });
    expect(await disk.started).toBe('cp-environments-v2');
    expect(confirmed).toBe(false);
    await act(async () => {
      disk.reject();
      await expect(saving).rejects.toThrow(/Try again/);
    });
    expect(confirmed).toBe(false);
    expect(store().getEnvironment('env')!.workflows).toEqual([]);
    expect(JSON.stringify({ selected, draft })).toBe(input);
    expect(sheet().isOpen).toBe(true);
    const retry = pauseEnvironmentWrite();
    act(() => {
      saving = submit().then(() => {
        confirmed = true;
      });
    });
    expect(confirmed).toBe(false);
    await act(async () => {
      retry.finish();
      await saving;
    });
    expect(confirmed).toBe(true);
    await act(async () => {
      await useEnvironmentStore.persist.rehydrate();
    });
    expect(
      store()
        .getEnvironment('env')!
        .workflows.map(({ name }) => name),
    ).toEqual(source === 'file' ? ['Cabin draft'] : ['Portrait', 'Portrait copy']);
  },
);

it.each(['file', 'history'])(
  'preserves the %s selection if the native portal dismisses before a failed real store write, one retry',
  async (mode) => {
    jest.clearAllMocks();
    open();
    const option = (label: string) => tree.root.findAllByType(SheetOption).find((s) => s.props.label === label)!.props;
    const rows = () =>
      tree.root.findAll((n) => n.props.accessibilityRole === 'checkbox' && !!n.props.onPress, { deep: false });
    const visibleSheet = () => tree.root.findByType(Sheet);
    const save = () =>
      (mode === 'history'
        ? tree.root.findAllByType(Action).find((n) => n.props.testID === 'history-add')!
        : visibleSheet().findByType(Action)
      ).props.onPress();
    if (mode === 'file') {
      jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
        canceled: false,
        assets: [{ uri: 'file:///Portrait.json', name: 'Portrait.json', size: 100, lastModified: 1 }],
      });
      await act(async () => option('From a file').onPress());
      act(() => tree.root.findByType(Field).props.onChange('Cabin draft'));
    } else {
      act(() => option('From history').onPress());
      rows().forEach((r) => act(() => r.props.onPress()));
    }
    const disk = pauseEnvironmentWrite();
    const dismiss = visibleSheet().props.onDismiss;
    let saving!: Promise<void>;
    act(() => {
      saving = save();
    });
    expect(await disk.started).toBe('cp-environments-v2');
    expect(visibleSheet().props.dismissible).toBe(false);
    act(() => dismiss());
    expect(sheet().isOpen).toBe(true);
    expect(showToast.success).not.toHaveBeenCalled();
    await act(async () => {
      disk.reject();
      await saving;
    });
    expect(sheet().isOpen).toBe(true);
    expect(visibleSheet().props.open).toBe(true);
    expect(showToast.success).not.toHaveBeenCalled();
    expect(store().getEnvironment('env')!.workflows).toEqual([]);
    if (mode === 'file') expect(tree.root.findByType(Field).props.value).toBe('Cabin draft');
    else expect(rows().map((r) => r.props.accessibilityState.checked)).toEqual([true, true]);
    const retry = pauseEnvironmentWrite();
    act(() => {
      saving = save();
      save();
    });
    expect(await retry.started).toBe('cp-environments-v2');
    expect(showToast.success).not.toHaveBeenCalled();
    await act(async () => {
      retry.finish();
      await saving;
    });
    expect(showToast.success).not.toHaveBeenCalled();
    act(() => visibleSheet().props.onDismiss());
    expect(showToast.success).toHaveBeenCalledTimes(1);
    expect(sheet().isOpen).toBe(false);
    await act(async () => {
      await useEnvironmentStore.persist.rehydrate();
    });
    expect(
      store()
        .getEnvironment('env')!
        .workflows.map(({ name }) => name),
    ).toEqual(mode === 'file' ? ['Cabin draft'] : ['Portrait', 'Portrait copy']);
  },
);

it('rejects a typed duplicate workflow name before asking storage to save it', async () => {
  await act(async () => store().updateEnvironment('env', { workflows: [mockPortrait] }));
  open();
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
    canceled: false,
    assets: [{ uri: 'file:///Portrait.json', name: 'Portrait.json', size: 100, lastModified: 1 }],
  });
  const pick = tree.root.findAllByType(SheetOption).find((n) => n.props.label === 'From a file')!;
  await act(async () => pick.props.onPress());
  const name = () => tree.root.findByType(Field).props;
  expect(name().value).toBe('Portrait copy');
  act(() => name().onChange('portrait'));
  const submit = () => tree.root.findByType(Sheet).findByType(Action).props.onPress();
  await act(async () => submit());
  expect(name().error).toMatch(/already/);
  expect(store().getEnvironment('env')?.workflows).toHaveLength(1);
  act(() => name().onChange('Dusk'));
  await act(async () => submit());
  expect(
    store()
      .getEnvironment('env')
      ?.workflows.map((w) => w.name),
  ).toEqual(['Portrait', 'Dusk']);
});
