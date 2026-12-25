import { useState } from 'react';
import { Pressable } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import * as Clipboard from 'expo-clipboard';
import * as DocumentPicker from 'expo-document-picker';
import { AddWorkflowSheet } from '@/features/workflow/components/import-workflow-modal';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { Notice } from '@/components/ui/design-system/notice';
import { pickWorkflowImage } from '@/features/workflow/services/pick-workflow-image';
import { showToast } from '@/utils/toast';

const mockAskBeforeBack = jest.fn();
jest.mock('@/features/workflow/services/pick-workflow-image', () => ({ pickWorkflowImage: jest.fn() }));
jest.mock('expo-file-system', () => ({
  File: jest.fn().mockImplementation(() => ({ text: async () => '{"10":{"class_type":"Example","inputs":{}}}' })),
}));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn() }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
const mockHistory = [
  { id: 'a', data: {}, name: 'Sample' },
  { id: 'b', data: {}, name: 'Second' },
];
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: (select: any) => select({ assets: mockHistory }),
}));
jest.mock('react-native-gesture-handler', () => ({ GestureHandlerRootView: 'GestureRoot' }));
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: 'Safe', SafeAreaView: 'SafeView' }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: 'BottomSheets' }));
jest.mock('@/components/layout/app-bar', () => ({ AppBar: ({ bottomElement }: any) => bottomElement }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: () => null }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => true }));
jest.mock('@/hooks/use-device-layout', () => ({ usePageGutter: () => 21 }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Surface' }));
jest.mock('@/features/workflow/components/workflow-print', () => ({ WorkflowPrint: () => null }));
jest.mock('@/features/server/stores/server-store', () => ({}));
jest.mock('@/services/image-storage', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  Field: () => null,
  Row: ({ children }: any) => children,
  Copy: () => null,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchNoMatch: () => null, SearchField: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children, footer }: any) => {
    const react = jest.requireActual('react');
    return react.createElement(react.Fragment, null, children, footer);
  },
  SheetActions: ({ children }: any) => children,
  useDiscardGuard: (dirty: boolean, close: () => void) => ({
    request: dirty ? () => mockAskBeforeBack(close) : close,
    asking: false,
    confirm: null,
  }),
  SheetOption: () => null,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ContentGroup: ({ children }: any) => children,
  ItemList: ({ children, limit }: any) => children.slice(0, limit),
  ItemRow: 'Row',
  SheetSection: ({ children }: any) => children,
}));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/common/selectors/bottom-sheet/item', () => ({ getOptionSurfaceStyle: () => ({}) }));
jest.mock('@/constants/icons', () => ({
  Workflow: 'Graph',
  ChevronDown: 'Down',
  ChevronRight: 'Next',
  Info: 'Info',
  Check: () => null,
  ImagePlus: () => null,
  X: () => null,
}));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn(), info: jest.fn() } }));

const workflow = '{"10":{"class_type":"Example","inputs":{}}}';
let tree: ReactTestRenderer;
const onClose = jest.fn();
const onAdd = jest.fn();
const option = (label: string) => tree.root.findAllByType(SheetOption).find((node) => node.props.label === label)!;

const pasteButton = () => tree.root.findByProps({ testID: 'workflow-paste-json' }).props;
const reviewJson = () => tree.root.findByProps({ testID: 'workflow-review-json' }).props;
const openText = () => act(() => option('From clipboard').props.onPress());
async function loadClipboard() {
  openText();
  await act(async () => pasteButton().onPress());
  act(() => reviewJson().onPress());
}

beforeEach(() => {
  jest.clearAllMocks();
  act(() => {
    tree = create(<AddWorkflowSheet isOpen environment onClose={onClose} onAdd={onAdd} onAddFromHistory={jest.fn()} />);
  });
});
afterEach(() => act(() => tree.unmount()));

it.each([
  ['empty clipboard', '', 'Clipboard is empty'],
  ['invalid workflow', '{}', 'Could not load workflow'],
  ['denied clipboard', undefined, 'Could not read clipboard'],
])('handles clipboard failures inside the text step and waits for explicit review (%s)', async (_, input, title) => {
  openText();
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  expect(reviewJson().disabled).toBe(true);
  expect(tree.root.findByType(Sheet).props.title).toBe('From clipboard');
  if (input === undefined) jest.mocked(Clipboard.getStringAsync).mockRejectedValueOnce(new Error('denied'));
  else jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(input!);
  await act(async () => pasteButton().onPress());
  if (input) act(() => reviewJson().onPress());
  expect(tree.root.findByType(Notice).props.title).toBe(title);
  expect(tree.root.findByType(Field).props.value).toBe(input ?? '');
  expect(option('From history')).toBeUndefined();
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(workflow);
  await act(async () => pasteButton().onPress());
  expect(tree.root.findByType(Field).props.value).toBe(workflow);
  expect(onAdd).not.toHaveBeenCalled();
  act(() => reviewJson().onPress());
  expect(tree.root.findAllByType(Notice)).toHaveLength(0);
  expect(tree.root.findByType(Field).props.value).toBe('Imported workflow');
  expect(showToast.success).not.toHaveBeenCalled();
  expect(showToast.error).not.toHaveBeenCalled();
});

it('reopens the file picker to retry a failed file read', async () => {
  jest
    .mocked(DocumentPicker.getDocumentAsync)
    .mockRejectedValueOnce(new Error('read failed'))
    .mockResolvedValueOnce({ canceled: true, assets: null });
  await act(async () => option('From a file').props.onPress());
  await act(async () => tree.root.findByType(Notice).props.action.onPress());
  expect(DocumentPicker.getDocumentAsync).toHaveBeenCalledTimes(2);
  expect(option('From clipboard')).toBeDefined();
  expect(showToast.error).not.toHaveBeenCalled();
});

it('keeps the reviewed draft after a failed save and confirms the actual add on the page', async () => {
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(workflow);
  await loadClipboard();
  onAdd.mockRejectedValueOnce(new Error('save failed')).mockResolvedValueOnce(undefined);
  const add = () => tree.root.findByType(Action).props.onPress();
  await act(async () => add());
  expect(tree.root.findByType(Notice).props.title).toBe('Could not add workflow');
  expect(tree.root.findByType(Field).props.value).toBe('Imported workflow');
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => add());
  const sheet = tree.root.findByType(Sheet);
  expect(sheet.props.open).toBe(false);
  expect(showToast.success).not.toHaveBeenCalled();
  // Programmatic dismissal has no preceding onClose.
  act(() => sheet.props.onDismiss());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(showToast.success).toHaveBeenCalledWith('Workflow added');
  expect(showToast.success).toHaveBeenCalledTimes(1);
});

const historyAdded = jest.fn();
function Launcher() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Pressable testID="add-next" onPress={() => setOpen(true)} />
      <AddWorkflowSheet
        isOpen={open}
        environment
        onClose={() => {
          onClose();
          setOpen(false);
        }}
        onAdd={onAdd}
        onAddFromHistory={historyAdded}
      />
    </>
  );
}
it.each(['file', 'history'])(
  'can add twice to the same page using %s; submit and dismissal run once each',
  async (source) => {
    act(() => tree.update(<Launcher />));
    for (let attempt = 1; attempt <= 2; attempt++) {
      if (source === 'file') {
        jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValueOnce({
          canceled: false,
          assets: [{ uri: 'file:///Lighthouse.json', name: 'Lighthouse.json', size: 100, lastModified: 1 }],
        });
        await act(async () => option('From a file').props.onPress());
        expect(tree.root.findByType(Field).props.value).toBe('Lighthouse');
      } else {
        act(() => option('From history').props.onPress());
        const rows = tree.root.findAll((node) => node.props.accessibilityRole === 'checkbox' && !!node.props.onPress, {
          deep: false,
        });
        expect(rows).toHaveLength(2);
        rows.forEach((row) => act(() => row.props.onPress()));
      }
      const beforeSubmit = tree.root.findByType(Sheet).props.onDismiss;
      const submit = tree.root.findByType(Action).props.onPress;
      await act(async () => {
        await Promise.all([submit(), submit()]);
      });
      const sheet = tree.root.findByType(Sheet);
      expect(sheet.props.open).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(attempt - 1);
      // Depending on when the portal updates, either callback can finish this opening.
      const afterSubmit = sheet.props.onDismiss;
      act(() => {
        (attempt === 1 ? beforeSubmit : afterSubmit)();
        (attempt === 1 ? afterSubmit : beforeSubmit)();
      });
      expect(onClose).toHaveBeenCalledTimes(attempt);
      expect(showToast.success).toHaveBeenCalledTimes(attempt);
      expect(source === 'file' ? onAdd : historyAdded).toHaveBeenCalledTimes(attempt);
      expect(tree.root.findAllByType(Sheet)).toHaveLength(0);
      if (attempt === 1)
        act(() =>
          tree.root
            .findAll((node) => node.props.testID === 'add-next' && !!node.props.onPress, { deep: false })[0]
            .props.onPress(),
        );
    }
    if (source === 'history') expect(showToast.success).toHaveBeenLastCalledWith('2 workflows added');
  },
);

it('notifies the parent once on a normal native cancellation and never shows success', () => {
  const sheet = tree.root.findByType(Sheet);
  act(() => {
    sheet.props.onClose();
    sheet.props.onDismiss();
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(showToast.success).not.toHaveBeenCalled();
});

it('an empty name shows an error; a changed draft asks before going back to source', async () => {
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(workflow);
  await loadClipboard();
  const field = () => tree.root.findByType(Field).props;
  act(() => field().onChange('  '));
  await act(async () => tree.root.findByType(Action).props.onPress());
  expect(field().error).toBe('Enter a workflow name');
  expect(onAdd).not.toHaveBeenCalled();
  act(() => field().onChange('Portrait'));
  expect(field().error).toBeUndefined();
  expect(tree.root.findByType(Sheet).props.dirty).toBe(true);
  act(() => tree.root.findByType(Sheet).props.onBack());
  expect(mockAskBeforeBack).toHaveBeenCalledTimes(1);
  expect(field().value).toBe('Portrait');
  act(() => mockAskBeforeBack.mock.calls[0][0]());
  expect(field().value).toBe(workflow);
  act(() => tree.root.findByType(Sheet).props.onBack());
  expect(mockAskBeforeBack).toHaveBeenCalledTimes(2);
  act(() => mockAskBeforeBack.mock.calls[1][0]());
  expect(option('From a file')).toBeDefined();
  expect(onClose).not.toHaveBeenCalled();
});

it('shows the file or clipboard source and six nodes before saving an environment workflow', async () => {
  const data = Object.fromEntries(Array.from({ length: 8 }, (_, id) => [id, { class_type: 'Node', inputs: {} }]));
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(JSON.stringify(data));
  await loadClipboard();
  expect(tree.root.findAll((node) => node.props.children === 'Clipboard')).toHaveLength(1);
  expect(tree.root.findAllByType('Row' as any)).toHaveLength(6);
  const more = tree.root.find((node) => node.props.moreLabel === 'All nodes');
  act(() => more.props.onMore());
  expect(tree.root.findAllByType(Sheet).at(-1)!.props.title).toEqual('Saved nodes');
  expect(onAdd).not.toHaveBeenCalled();
});

it('locks other sources during a clipboard read and previews five nodes from a large workflow', async () => {
  act(() => tree.update(<AddWorkflowSheet isOpen onClose={onClose} onAdd={onAdd} onAddFromHistory={jest.fn()} />));
  let resolve!: (value: string) => void;
  jest.mocked(Clipboard.getStringAsync).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  const file = option('From a file').props.onPress;
  openText();
  const paste = pasteButton().onPress;
  act(() => {
    void paste();
    void paste();
    void file();
  });
  expect(Clipboard.getStringAsync).toHaveBeenCalledTimes(1);
  expect(DocumentPicker.getDocumentAsync).not.toHaveBeenCalled();
  expect(pasteButton().disabled).toBe(true);
  expect(reviewJson().disabled).toBe(true);
  const data = Object.fromEntries(
    Array.from({ length: 18 }, (_, index) => [String(index), { class_type: 'Node', inputs: {} }]),
  );
  await act(async () => resolve(JSON.stringify(data)));
  act(() => reviewJson().onPress());
  const preview = tree.root.findByProps({ testID: 'workflow-preview-nodes' });
  expect(preview.props.accessibilityState.expanded).toBe(false);
  expect(tree.root.findAll((node) => node.props.children === 'Node')).toHaveLength(0);
  act(() => preview.props.onPress());
  expect(preview.props.accessibilityState.expanded).toBe(true);
  expect(tree.root.findAllByType('Row' as any)).toHaveLength(5);
  expect(tree.root.findAll((node) => node.props.moreLabel === 'See all 18 nodes')).toHaveLength(1);
});

it('offers only the other server’s history and preserves selected items through search', async () => {
  act(() =>
    tree.update(
      <AddWorkflowSheet
        isOpen
        environment
        onClose={onClose}
        onAdd={onAdd}
        history={{ installed: new Set(['a']), serverNames: new Map([['b', 'Studio']]) }}
        onAddFromHistory={historyAdded}
      />,
    ),
  );
  act(() => option('From history').props.onPress());
  const rows = tree.root.findAll((node) => node.props.accessibilityRole === 'checkbox' && !!node.props.onPress, {
    deep: false,
  });
  expect(rows).toHaveLength(1);
  expect(rows[0].props.accessibilityLabel).toContain('Second, Studio');
  act(() => rows[0].props.onPress());
  act(() => tree.root.find((node) => node.props.label === 'Search workflows').props.onChange('Sec'));
  await act(async () => tree.root.findByType(Action).props.onPress());
  expect(historyAdded).toHaveBeenCalledWith([expect.objectContaining({ id: 'b' })]);
});

it('preview selection and removal have independent targets and never save a removed draft image', async () => {
  act(() => tree.update(<AddWorkflowSheet isOpen onClose={onClose} onAdd={onAdd} onAddFromHistory={historyAdded} />));
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(workflow);
  await loadClipboard();
  jest.mocked(pickWorkflowImage).mockResolvedValueOnce('file:///preview.png');
  await act(async () =>
    tree.root
      .findAll((node) => node.props.accessibilityLabel === 'Add cover' && !!node.props.onPress, { deep: false })[0]
      .props.onPress(),
  );
  const remove = tree.root.findAllByType(Action).find((node) => node.props.label === 'Remove cover')!;
  expect(remove).toBeDefined();
  act(() => remove.props.onPress());
  await act(async () => tree.root.findByType(Action).props.onPress());
  expect(onAdd).toHaveBeenCalledWith(expect.objectContaining({ thumbnail: undefined }));
});

test('a late rejected history import reopens the same checked rows and only confirms after retry', async () => {
  act(() => tree.update(<Launcher />));
  act(() => option('From history').props.onPress());
  const rows = () =>
    tree.root.findAll((node) => node.props.accessibilityRole === 'checkbox' && !!node.props.onPress, { deep: false });
  for (const row of rows()) act(() => row.props.onPress());
  let reject!: (reason: Error) => void;
  historyAdded.mockImplementationOnce(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  let saving!: Promise<void>;
  const dismiss = tree.root.findByType(Sheet).props.onDismiss;
  act(() => {
    saving = tree.root.findByType(Action).props.onPress();
  });
  expect(tree.root.findByType(Action).props.loading).toBe(true);
  act(() => dismiss());
  expect(onClose).not.toHaveBeenCalled();
  expect(showToast.success).not.toHaveBeenCalled();
  await act(async () => {
    reject(new Error('disk'));
    await saving;
  });
  expect(tree.root.findByType(Sheet).props.open).toBe(true);
  expect(rows().map((node) => node.props.accessibilityState.checked)).toEqual([true, true]);
  expect(tree.root.findByType(Notice).props.title).toBe('Could not add workflows');
  await act(async () => tree.root.findByType(Action).props.onPress());
  act(() => tree.root.findByType(Sheet).props.onDismiss());
  expect(historyAdded.mock.calls[0][0]).toEqual(historyAdded.mock.calls[1][0]);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(jest.mocked(showToast.success).mock.calls).toEqual([['2 workflows added']]);
});
