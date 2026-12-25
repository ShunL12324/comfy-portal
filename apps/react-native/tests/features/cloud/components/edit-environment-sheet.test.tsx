import { pauseEnvironmentWrite } from '../../../support/environment-write';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { Notice } from '@/components/ui/design-system/notice';
import { DestructiveAction, Sheet } from '@/components/ui/design-system/overlays';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { ItemRow } from '@/components/ui/design-system/sheet-content';
import { EditEnvironmentSheet } from '@/features/cloud/components/edit-environment-sheet';
import { EnvironmentMenu } from '@/features/cloud/components/environment-menu';
import { pickEnvironment, shareEnvironment } from '@/features/cloud/services/environment-file';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { exportEnvironment } from '@/features/cloud/utils/environment-io';
import { showToast } from '@/utils/toast';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush }) }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children }: any) => children,
  SheetActions: ({ children }: any) => children,
  DestructiveAction: () => null,
  useDiscardGuard: (_dirty: boolean, close: () => void) => ({ request: close, asking: false, confirm: null }),
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  StateIcon: () => null,
  Copy: () => null,
  Field: () => null,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ItemRow: () => null,
  SheetLoading: () => null,
  ContentGroup: ({ children }: any) => children,
}));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/features/cloud/services/environment-file', () => ({
  pickEnvironment: jest.fn(),
  environmentFilename: (s: string) => s + '.json',
  shareEnvironment: jest.fn(),
}));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/utils/uuid', () => {
  let id = 0;
  return { generateUUID: () => 'env-' + ++id };
});

const store = useEnvironmentStore.getState;
const studio = { name: 'Studio', description: 'Day', models: [], extensions: [], workflows: [] };
const onClose = jest.fn();
const onCreated = jest.fn();
const onDeleted = jest.fn();
let tree: ReactTestRenderer;
const open = (id?: string) => {
  act(() => {
    tree = create(<EnvironmentMenu {...{ id, onClose, onCreated, onDeleted }} />);
  });
};
const option = (id: string) => tree.root.findAllByType(ItemRow).find((row) => row.props.testID === id)!.props.onPress;
const sheet = () => tree.root.findByType(Sheet).props;
const save = () => tree.root.findByType(Action).props.onPress();
const name = () => tree.root.findAllByType(Field)[0].props;
const file = () => option('environment-file')();
const confirm = () => tree.root.findByType(ConfirmDialog).props;
beforeEach(async () => {
  jest.clearAllMocks();
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({ environments: [] });
});
afterEach(() => act(() => tree.unmount()));

it('creates one copy from a repeated press and opens it only after dismissal', async () => {
  const id = await store().addEnvironment(studio);
  open(id);
  const press = option('environment-copy');
  await act(async () => {
    await Promise.all([press(), press()]);
  });
  expect(sheet().open).toBe(false);
  expect(onCreated).not.toHaveBeenCalled();
  expect(store().environments).toHaveLength(2);
  await act(async () => sheet().onDismiss());
  expect(store().environments.map((item) => item.name)).toEqual(['Studio', 'Studio copy']);
  expect(onCreated).toHaveBeenCalledWith(store().environments[1].id);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(showToast.success).toHaveBeenCalledTimes(1);
});

it('keeps an Agent edit made after the form opened and reports the conflict inline', async () => {
  const id = await store().addEnvironment(studio);
  open(id);
  act(() => option('environment-edit')());
  await act(async () => sheet().onDismiss());
  act(() => name().onChange('Draft'));
  await store().updateEnvironment(id, { description: 'Agent edit' });
  await act(async () => save());
  expect(tree.root.findByType(Notice).props.title).toMatch(/saved name or description changed/);
  expect(store().getEnvironment(id)).toMatchObject({ name: 'Studio', description: 'Agent edit' });
  expect(sheet().open).toBe(true);
  expect(sheet().dirty).toBe(true);
});

it('cancels deletion or waits for both sheets to dismiss before deleting only the selected entry', async () => {
  const id = await store().addEnvironment(studio);
  const other = (await store().duplicateEnvironment(id))!;
  open(id);
  const remove = () => tree.root.findByType(DestructiveAction).props.onPress();
  act(remove);
  expect(confirm()).toMatchObject({
    isOpen: true,
    subject: 'Studio',
    description: 'Original files and server workflows stay in place.',
  });
  act(() => confirm().onClose());
  act(() => confirm().onDismiss());
  expect(sheet().open).toBe(true);
  expect(store().environments).toHaveLength(2);
  act(remove);
  act(() => confirm().onConfirm());
  act(() => confirm().onDismiss());
  expect(sheet().open).toBe(false);
  expect(store().environments).toHaveLength(2);
  await act(async () => sheet().onDismiss());
  expect(onDeleted).toHaveBeenCalledTimes(1);
  expect(store().environments.map((item) => item.id)).toEqual([other]);
});

it('opens one picker for two fast presses, retries cancellation, and stores one file under a fresh name', async () => {
  await store().addEnvironment(studio);
  open();
  jest.mocked(pickEnvironment).mockResolvedValueOnce(null).mockResolvedValue(studio);
  await act(async () => {
    await Promise.all([file(), file()]);
  });
  expect(pickEnvironment).toHaveBeenCalledTimes(1);
  expect(sheet().open).toBe(true);
  expect(store().environments).toHaveLength(1);
  await act(async () => {
    await Promise.all([file(), file()]);
  });
  expect(pickEnvironment).toHaveBeenCalledTimes(2);
  expect(store().environments).toHaveLength(1);
  act(() => sheet().onDismiss());
  expect(name().value).toBe('Studio copy');
  expect(option('environment-preview')).toBeDefined();
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(store().environments.map((item) => item.name)).toEqual(['Studio', 'Studio copy']);
  await act(async () => sheet().onDismiss());
  expect(onCreated).toHaveBeenCalledTimes(1);
});

it('reviews resources within the import sheet and returns to the unsaved name', async () => {
  open();
  jest.mocked(pickEnvironment).mockResolvedValueOnce({
    ...studio,
    extensions: ['https://github.com/studio/exposure'],
  });
  await act(async () => {
    await file();
  });
  act(() => sheet().onDismiss());
  act(() => name().onChange('Changed title'));
  act(() => option('environment-preview')());
  expect(tree.root.findAllByType(Sheet)).toHaveLength(1);
  expect(sheet()).toMatchObject({ title: 'Resources', open: true, dirty: true });
  expect(tree.root.findByType(ItemRow).props.title).toMatch(/exposure/i);
  act(() => sheet().onBack());
  expect(sheet()).toMatchObject({ title: 'Import environment', open: true, dirty: true });
  expect(name().value).toBe('Changed title');
  expect(onClose).not.toHaveBeenCalled();
  expect(onCreated).not.toHaveBeenCalled();
});

it('blocks legacy private links before sharing and keeps the original environment unchanged', async () => {
  const id = await store().addEnvironment(studio);
  const original = { ...store().getEnvironment(id)!, extensions: ['https://github.com/o/r?token=private-value'] };
  useEnvironmentStore.setState({ environments: [original] });
  open(id);
  jest.mocked(shareEnvironment).mockImplementation(async (item) => {
    exportEnvironment(item);
  });
  await act(async () => {
    await Promise.all([file(), file()]);
  });
  expect(shareEnvironment).not.toHaveBeenCalled();
  const message = tree.root.findByType(Notice).props.title;
  expect(message).toMatch(/Remove credentials/);
  expect(message).not.toContain('private-value');
  expect(store().getEnvironment(id)).toBe(original);
  expect(sheet().open).toBe(true);
});

it.each(['new', 'existing'])(
  'opens the %s assistant after exit only with a task or one environment identifier',
  async (mode) => {
    const id = mode === 'new' ? undefined : await store().addEnvironment(studio);
    open(id);
    const ask = option('environment-ask');
    act(() => {
      ask();
      ask();
    });
    expect(mockPush).not.toHaveBeenCalled();
    await act(async () => sheet().onDismiss());
    expect(mockPush).toHaveBeenCalledTimes(1);
    expect(mockPush).toHaveBeenCalledWith({
      pathname: '/agent',
      params: id ? { environmentId: id } : { task: 'create-environment' },
    });
  },
);

it('keeps an imported file or new draft separate from an existing library name', async () => {
  await store().addEnvironment(studio);
  open();
  act(() => option('environment-edit')());
  await act(async () => sheet().onDismiss());
  expect(tree.root.findByType(EditEnvironmentSheet).props.id).toBeUndefined();
  act(() => name().onChange(' studio '));
  await act(async () => save());
  expect(tree.root.findByType(Notice).props.title).toContain('already used');
  expect(store().environments).toHaveLength(1);
  act(() => name().onChange('Studio night'));
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  await act(async () => sheet().onDismiss());
  expect(store().environments.map(({ name }) => name)).toEqual(['Studio', 'Studio night']);
  expect(onCreated).toHaveBeenCalledTimes(1);
});

it('refuses to delete an environment replaced while confirmation was open', async () => {
  const id = await store().addEnvironment(studio);
  open(id);
  act(() => tree.root.findByType(DestructiveAction).props.onPress());
  await store().updateEnvironment(id, { description: 'Updated' });
  act(() => confirm().onConfirm());
  act(() => confirm().onDismiss());
  await act(async () => sheet().onDismiss());
  expect(onDeleted).not.toHaveBeenCalled();
  expect(store().getEnvironment(id)?.description).toBe('Updated');
  expect(showToast.error).toHaveBeenCalledTimes(1);
});

it.each(['create', 'rename'])('keeps a %s draft after dismissal races a failed write, retries once', async (mode) => {
  const id = mode === 'rename' ? await store().addEnvironment(studio) : undefined;
  const previous = await AsyncStorage.getItem('cp-environments-v2');
  open(id);
  act(() => option('environment-edit')());
  act(() => sheet().onDismiss());
  act(() => name().onChange('Night'));
  const disk = pauseEnvironmentWrite();
  let saving!: Promise<void>;
  act(() => {
    saving = save();
  });
  expect(await disk.started).toBe('cp-environments-v2');
  expect(sheet().dismissible).toBe(false);
  const oldDismiss = sheet().onDismiss;
  act(() => {
    sheet().onClose();
    oldDismiss();
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(onCreated).not.toHaveBeenCalled();
  expect(showToast.success).not.toHaveBeenCalled();
  await act(async () => {
    disk.reject();
    await saving;
  });
  expect(sheet().open).toBe(true);
  act(() => oldDismiss());
  expect(onClose).not.toHaveBeenCalled();
  expect(name().value).toBe('Night');
  expect(tree.root.findByType(Notice).props.title).toMatch(/Try again/);
  expect(await AsyncStorage.getItem('cp-environments-v2')).toBe(previous);
  expect(store().environments.map(({ name }) => name)).toEqual(id ? ['Studio'] : []);
  const retry = pauseEnvironmentWrite();
  act(() => {
    saving = save();
    sheet().onDismiss();
  });
  expect(onCreated).not.toHaveBeenCalled();
  expect(showToast.success).not.toHaveBeenCalled();
  await act(async () => {
    retry.finish();
    await saving;
  });
  act(() => sheet().onDismiss());
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onCreated).toHaveBeenCalledTimes(id ? 0 : 1);
  expect(showToast.success).toHaveBeenCalledTimes(id ? 1 : 0);
  await useEnvironmentStore.persist.rehydrate();
  expect(store().environments.map(({ name }) => name)).toEqual(['Night']);
});

it.each(['file', 'copy'])(
  'retries the same %s after storage fails without prompting for a second file or opening early',
  async (mode) => {
    const source = await store().addEnvironment(studio);
    open(mode === 'copy' ? source : undefined);
    jest.mocked(pickEnvironment).mockResolvedValueOnce(studio);
    if (mode === 'file') {
      await act(async () => {
        await file();
      });
      act(() => sheet().onDismiss());
      expect(name().value).toBe('Studio copy');
    }
    const disk = pauseEnvironmentWrite();
    let saving!: Promise<void>;
    await act(async () => {
      saving = mode === 'file' ? save() : option('environment-copy')();
      await disk.started;
    });
    act(() => sheet().onDismiss());
    expect(onCreated).not.toHaveBeenCalled();
    await act(async () => {
      disk.reject();
      await saving;
    });
    expect(store().environments.map(({ name }) => name)).toEqual(['Studio']);
    expect(sheet().open).toBe(true);
    expect(tree.root.findByType(Notice).props.title).not.toContain('fake-private');
    const retry = mode === 'file' ? save : tree.root.findByType(Notice).props.action.onPress;
    await act(async () => {
      await Promise.all([retry(), retry()]);
    });
    expect(onCreated).not.toHaveBeenCalled();
    act(() => sheet().onDismiss());
    expect(onCreated).toHaveBeenCalledTimes(1);
    expect(pickEnvironment).toHaveBeenCalledTimes(mode === 'copy' ? 0 : 1);
    expect(shareEnvironment).not.toHaveBeenCalled();
    expect(store().environments.map(({ name }) => name)).toEqual(['Studio', 'Studio copy']);
  },
);

it('ignores a late file tap once a cancelled sheet starts to close', async () => {
  open();
  const press = option('environment-file');
  act(() => sheet().onClose());
  await act(async () => press());
  expect(pickEnvironment).not.toHaveBeenCalled();
  act(() => sheet().onDismiss());
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('asks before handing a file to the share surface and retries from the reviewed version', async () => {
  const id = await store().addEnvironment(studio);
  open(id);
  await act(async () => {
    await file();
  });
  expect(shareEnvironment).not.toHaveBeenCalled();
  act(() => sheet().onDismiss());
  expect(sheet().title).toBe('Export environment');
  jest.mocked(shareEnvironment).mockRejectedValueOnce(new Error('private details')).mockResolvedValue(undefined);
  await act(async () => {
    await save();
  });
  expect(tree.root.findByType(Notice).props.title).not.toContain('private');
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(shareEnvironment).toHaveBeenCalledTimes(2);
  act(() => sheet().onDismiss());
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('keeps the same environment for a deletion retry after both overlays close', async () => {
  const id = await store().addEnvironment(studio);
  open(id);
  const source = store().getEnvironment(id);
  act(() => tree.root.findByType(DestructiveAction).props.onPress());
  act(() => confirm().onConfirm());
  act(() => confirm().onDismiss());
  const disk = pauseEnvironmentWrite();
  act(() => sheet().onDismiss());
  await disk.started;
  await act(async () => {
    disk.reject();
  });
  expect(store().getEnvironment(id)).toBe(source);
  expect(onDeleted).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(confirm()).toMatchObject({
    isOpen: true,
    subject: 'Studio',
    confirmText: 'Retry',
    error: 'Couldn’t save changes. Try again.',
  });
  act(() => confirm().onConfirm());
  await act(async () => confirm().onDismiss());
  expect(store().getEnvironment(id)).toBeUndefined();
  expect(onDeleted).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});
