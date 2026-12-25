import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { Notice } from '@/components/ui/design-system/notice';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { EditWorkflowModal } from '@/features/workflow/components/edit-workflow-modal';
import { WorkflowSourceSheet } from '@/features/workflow/components/workflow-source-sheet';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { pickWorkflowImage } from '@/features/workflow/services/pick-workflow-image';
import { saveWorkflowThumbnail } from '@/services/image-storage';
import { showToast } from '@/utils/toast';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => 'asset-' + ++next };
});

jest.mock('@/features/workflow/components/workflow-print', () => ({ WorkflowPrint: () => null }));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ContentGroup: ({ children }: any) => children }));
jest.mock('@/features/workflow/services/pick-workflow-image', () => ({ pickWorkflowImage: jest.fn() }));
jest.mock('@/services/image-storage', () => ({ saveWorkflowThumbnail: jest.fn() }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  Copy: () => null,
  Field: () => null,
  FieldLabel: () => null,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children, footer }: any) => (
    <>
      {children}
      {footer}
    </>
  ),
  SheetOption: () => null,
  SheetActions: ({ children }: any) => children,
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/ui/view', () => ({ View: ({ children }: any) => children }));
jest.mock('@/constants/icons', () => ({ ChevronRight: () => null, EyeOff: () => null, ImagePlus: () => null }));
jest.mock('expo-image', () => ({ Image: () => null }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), info: jest.fn(), error: jest.fn() } }));

const onClose = jest.fn();
const store = useWorkflowStore.getState;
const graph = (seed: number) => ({ '1': { id: '1', class_type: 'KSampler', inputs: { seed }, _meta: undefined } });
const incoming = { name: 'Portrait', data: graph(22), modified: 2, size: 7 };
let tree: ReactTestRenderer;
let id: string;
const workflow = () => store().workflow.find((record) => record.id === id)!;
const action = (label: string) =>
  (tree.root.findAllByType(Action).find((node) => node.props.children === label) ??
    tree.root.findAllByType(SheetOption).find((node) => node.props.label === label))!.props.onPress;
const confirm = () => tree.root.findByType(ConfirmDialog).props.onConfirm();
const field = () => tree.root.findByType(Field).props;
const choose = async () => act(async () => tree.root.findByType(PressSurface).props.onPress());
const mount = (mode: 'file' | 'server' | 'update' | 'missing' = 'file', removeOnly = false) => {
  id = store().addWorkflow({
    serverId: 'a',
    name: 'Portrait',
    data: graph(1),
    addMethod: mode === 'file' ? 'file' : 'server-sync',
    serverSync:
      mode === 'file'
        ? undefined
        : {
            filename: 'Portrait.json',
            sourceMissing: mode === 'missing',
            incoming: mode === 'update' ? incoming : undefined,
          },
  });
  act(() => {
    tree = create(
      mode === 'missing' || mode === 'update' ? (
        <WorkflowSourceSheet id={id} open onClose={onClose} />
      ) : (
        <EditWorkflowModal workflowId={id} isOpen removeOnly={removeOnly} onClose={onClose} />
      ),
    );
  });
};

beforeEach(async () => {
  await useWorkflowStore.persist.rehydrate();
  useWorkflowStore.setState({ workflow: [], bindings: [], assets: [], hiddenServerWorkflows: {} });
  jest.clearAllMocks();
  jest.mocked(pickWorkflowImage).mockResolvedValue('file:///cache/cropped.jpg');
  jest.mocked(saveWorkflowThumbnail).mockResolvedValue({ path: 'file:///pool/preview.jpg' });
});
afterEach(() => act(() => tree.unmount()));

it('stages the full frame, marks edits for discard confirmation and never copies the cancelled preview', async () => {
  mount();
  await choose();
  expect(pickWorkflowImage).toHaveBeenCalledWith();
  expect(tree.root.findByType(Sheet).props.dirty).toBe(true);
  expect(tree.root.findByType(Sheet).props.onClose).toBe(onClose);
  expect(onClose).not.toHaveBeenCalled();
  expect(saveWorkflowThumbnail).not.toHaveBeenCalled();
  expect(workflow().thumbnail).toBeUndefined();
});

it('rejects blank names, limits renames to 50 and keeps a concurrent thumbnail change', async () => {
  mount();
  act(() => field().onChange('  '));
  await act(async () => action('Save changes')());
  expect(field().error).toBe('Name is required');
  act(() => {
    field().onChange('x'.repeat(55));
    store().updateWorkflow(id, { thumbnail: 'file:///another.jpg' });
  });
  await act(async () => action('Save changes')());
  expect(workflow()).toMatchObject({ name: 'x'.repeat(50), thumbnail: 'file:///another.jpg' });
  expect(saveWorkflowThumbnail).not.toHaveBeenCalled();
});

it('locks while copying, saves once, and preserves a newer graph and concurrent rename', async () => {
  mount();
  await choose();
  const save = action('Save changes');
  let finish!: (value: { path: string }) => void;
  jest.mocked(saveWorkflowThumbnail).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  let done!: Promise<void>;
  act(() => {
    done = save();
    void save();
  });
  expect(tree.root.findByType(Sheet).props.dismissible).toBe(false);
  act(() => {
    store().updateNodeInput(id, '1', 'seed', 99);
    store().updateWorkflow(id, { name: 'Newer' });
  });
  const data = workflow().data;
  await act(async () => {
    finish({ path: 'file:///pool/new.jpg' });
    await done;
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(saveWorkflowThumbnail).toHaveBeenCalledTimes(1);
  expect(workflow()).toMatchObject({ name: 'Newer', thumbnail: 'file:///pool/new.jpg' });
  expect(workflow().data).toBe(data);
  expect(data['1'].inputs.seed).toBe(99);
});

it.each(['changed thumbnail', 'removed binding', 'renamed'])(
  'does not overwrite a %s while copying and cleans the unused file',
  async (kind) => {
    mount();
    await choose();
    act(() => field().onChange('New'));
    const save = action('Save changes');
    await act(async () => {
      const pending = save();
      if (kind === 'changed thumbnail') store().updateWorkflow(id, { thumbnail: 'file:///other.jpg' });
      else if (kind === 'removed binding') store().removeWorkflow(id);
      else store().updateWorkflow(id, { name: 'Newer' });
      await pending;
    });
    expect(saveWorkflowThumbnail).toHaveBeenLastCalledWith({
      serverId: 'a',
      workflowId: id,
      imageUri: 'file:///pool/preview.jpg',
      delete: true,
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(store().assets[0].name).toBe(kind === 'renamed' ? 'Newer' : 'Portrait');
    expect(store().assets[0].thumbnail).toBe(kind === 'changed thumbnail' ? 'file:///other.jpg' : undefined);
  },
);

it('keeps a failed copy editable and allows retry', async () => {
  mount();
  await choose();
  jest.mocked(saveWorkflowThumbnail).mockRejectedValueOnce(new Error('disk'));
  await act(async () => action('Save changes')());
  expect(tree.root.findByType(Notice).props.title).toContain('Could not update');
  expect(tree.root.findByType(Sheet).props.dismissible).toBe(true);
  expect(workflow().thumbnail).toBeUndefined();
  await act(async () => action('Save changes')());
  expect(workflow().thumbnail).toBe('file:///pool/preview.jpg');
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each(['server', 'file'] as const)('confirms %s removal and keeps the reusable asset', async (mode) => {
  mount(mode, true);
  expect(tree.root.findByType(ConfirmDialog).props.destructive).toBe(mode === 'file');
  await act(async () => confirm());
  expect(store().workflow).toHaveLength(0);
  expect(store().assets).toHaveLength(1);
  expect(store().hiddenServerWorkflows.a).toEqual(mode === 'server' ? ['Portrait.json'] : undefined);
  expect(showToast.success).toHaveBeenCalledWith(mode === 'server' ? 'Workflow hidden' : 'Workflow removed');
});

it.each(['edited graph', 'new source', 'lost source'] as const)(
  'refuses a stale destructive replacement after %s',
  async (kind) => {
    mount('update');
    act(action('Replace local version'));
    act(() => {
      if (kind === 'edited graph') store().updateNodeInput(id, '1', 'seed', 73);
      else
        store().updateWorkflow(id, {
          serverSync: {
            filename: 'Portrait.json',
            sourceMissing: kind === 'lost source',
            incoming: { ...incoming, data: graph(3) },
          },
        });
    });
    await act(async () => confirm());
    expect(workflow().data['1'].inputs.seed).toBe(kind === 'edited graph' ? 73 : 1);
    expect(showToast.success).not.toHaveBeenCalled();
    expect(showToast.info).toHaveBeenCalledWith('Workflow changed', expect.any(String));
  },
);

it.each([true, false])('applies only the reviewed source with local copy=%s', async (copy) => {
  mount('update');
  if (copy) await act(async () => action('Keep copy and update')());
  else {
    act(action('Replace local version'));
    await act(async () => confirm());
  }
  expect(workflow().data['1'].inputs.seed).toBe(22);
  expect(store().workflow).toHaveLength(copy ? 2 : 1);
  if (copy) expect(store().workflow[1].data['1'].inputs.seed).toBe(1);
});

it('does not detach a missing source that reappeared after the user saw it', async () => {
  mount('missing');
  const keep = action('Keep local copy');
  act(() => store().updateWorkflow(id, { serverSync: { filename: 'Portrait.json' } }));
  await act(async () => {
    await keep();
  });
  expect(workflow().addMethod).toBe('server-sync');
  expect(showToast.success).not.toHaveBeenCalled();
});
