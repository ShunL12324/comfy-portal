import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { router } from 'expo-router';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { EmptyState } from '@/components/self-ui/empty-state';
import { Notice } from '@/components/ui/design-system/notice';
import { SheetOption, Sheet } from '@/components/ui/design-system/overlays';
import { ItemRow, Property } from '@/components/ui/design-system/sheet-content';
import { EnvironmentResourceSheet } from '@/features/cloud/components/environment-resource-sheet';
import type { NodesRead } from '@/features/cloud/hooks/use-extension-nodes';
import { readHuggingFaceSize } from '@/features/cloud/services/model-access';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { resourceRows, type EnvironmentResource, type ResourceRow } from '@/features/cloud/utils/resource-list';
import { NodeList } from '@/features/workflow/components/node-list';
import { formatBytes } from '@/utils/format';
import { showToast } from '@/utils/toast';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: () => null }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: () => null }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ open, children }: any) => (open ? children : null),
  SheetOption: () => null,
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: () => null,
  StateIcon: () => null,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/search-field', () => ({}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  IdentityTile: () => null,
  ItemList: ({ children }: any) => children,
  ItemRow: () => null,
  LinkValue: () => null,
  Property: () => null,
  PropertyList: ({ children }: any) => children,
  SheetSection: ({ children }: any) => children,
}));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/features/cloud/hooks/use-extension-nodes', () => ({
  useExtensionNodes: () => ({ read: mockNodes, servers: [] }),
}));
jest.mock('@/features/cloud/services/model-access', () => ({ readHuggingFaceSize: jest.fn() }));
jest.mock('@/features/keys/components/key-sheet', () => ({ useKeySheet: () => ({ element: null }) }));
jest.mock('@/features/keys/stores/key-index-store', () => ({ useKeyEntry: () => undefined }));
jest.mock('@/features/workflow/components/node-list', () => ({ NodeList: () => null }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn() } }));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'studio' }));

const store = useEnvironmentStore.getState;
const current = () => store().getEnvironment('studio')!;
const model = { url: 'https://example.com/shared.sft', type: 'vae', filename: 'first.sft' };
const workflow = (file: string) => ({
  name: 'Portrait',
  data: { '1': { id: '1', class_type: 'Loader', _meta: undefined, inputs: { model: file } } },
});
let mockNodes: NodesRead;
let tree: ReactTestRenderer;
const onClose = jest.fn();
const onRemoved = jest.fn();
const content = (selected: ResourceRow | null) => (
  <EnvironmentResourceSheet environmentId="studio" onRemoved={onRemoved} selected={selected} onClose={onClose} />
);
function open(resource: EnvironmentResource, index: number) {
  const target = resourceRows(current(), resource)[index];
  act(() => {
    tree = create(content(target));
  });
}
async function finish() {
  expect(onClose).toHaveBeenCalled();
  act(() => tree.update(content(null)));
  await act(async () => tree.root.findAllByType(Sheet)[0].props.onDismiss());
}
const requestRemove = () => {
  const row = tree.root.findByType(SheetOption).props;
  expect(row).toMatchObject({ destructive: true, label: 'Remove resource' });
  act(() => row.onPress());
};
const confirm = () => tree.root.findByType(ConfirmDialog).props;
const remove = () => {
  requestRemove();
  expect(confirm().isOpen).toBe(true);
  act(() => confirm().onConfirm());
  act(() => confirm().onDismiss());
};
const property = (label: string) => tree.root.findAllByType(Property).find((node) => node.props.label === label)!.props;

beforeEach(async () => {
  jest.clearAllMocks();
  mockNodes = { state: 'none' };
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({ environments: [] });
  await store().addEnvironment({
    name: 'Studio',
    description: '',
    extensions: [],
    models: [model, { ...model, type: 'loras', filename: 'second.sft' }],
    workflows: [workflow('first.sft'), workflow('subfolder/second.sft')],
  });
});
afterEach(() => act(() => tree.unmount()));

it('shows the second model sharing a link and removes it even if the list reorders during dismissal', async () => {
  const [first, second] = current().models;
  open('models', 1);
  expect(property('Destination').value).toBe('models/loras');
  remove();
  await act(async () => {
    await store().updateEnvironment('studio', { models: [second, first] });
  });
  await finish();
  expect(current().models).toEqual([first]);
  expect(current().models[0]).toBe(first);
});

it('keeps a same-name graph bound to its own nodes across a reorder, then rejects a replacement', async () => {
  const [first, second] = current().workflows;
  open('workflows', 1);
  const shownGraph = () => tree.root.findByType(NodeList).props.workflow;
  expect(shownGraph()).toBe(second.data);
  expect(tree.root.findByType(NodeList).props.limit).toBe(3);
  await act(async () => {
    await store().updateEnvironment('studio', { workflows: [second, first] });
  });
  expect(shownGraph()).toBe(second.data);
  remove();
  await act(async () => {
    await store().updateEnvironment('studio', { workflows: [workflow('replacement.sft'), first] });
  });
  const replaced = current();
  expect(tree.root.findByType(EmptyState).props.title).toBe('Resource changed');
  await finish();
  expect(current()).toBe(replaced);
  expect(showToast.error).toHaveBeenCalledWith('Resource changed', expect.any(String));
  expect(showToast.success).not.toHaveBeenCalled();
});

it('drops a pending removal when the closing animation is interrupted by opening another row', async () => {
  const initial = current();
  open('models', 1);
  remove();
  act(() => tree.update(content(null)));
  act(() => tree.update(content(resourceRows(current(), 'models')[0])));
  expect(property('Destination').value).toBe('models/vae');
  act(() => tree.root.findAllByType(Sheet)[0].props.onClose());
  await finish();
  expect(current()).toBe(initial);
  expect(showToast.success).not.toHaveBeenCalled();
});

it.each(['models', 'extensions'] as const)(
  'does not read, copy or route a private %s link but allows local removal',
  async (resource) => {
    const privateModel = {
      ...model,
      url: 'https://huggingface.co/org/repo/resolve/main/first.sft?token=marked-secret',
    };
    const repo = 'https://github.com/Studio/Repo?token=marked-secret';
    const original = current();
    useEnvironmentStore.setState({
      environments: [
        { ...original, models: [model, privateModel], extensions: ['https://github.com/Studio/Repo', repo] },
      ],
    });
    open(resource, 1);
    const sheet = tree.root.findAllByType(Sheet)[0].props;
    expect([sheet.title, JSON.stringify(sheet.meta)].join(' ')).not.toContain('marked-secret');
    expect(tree.root.findByType(Notice).props.title).toMatch(/contains credentials/);
    expect(tree.root.findAllByType(Property)).toHaveLength(0);
    expect(tree.root.findAllByType(ItemRow)).toHaveLength(0);
    expect(readHuggingFaceSize).not.toHaveBeenCalled();
    remove();
    await finish();
    expect(current()[resource]).toHaveLength(1);
    expect(current()[resource][0]).toBe(resource === 'models' ? model : 'https://github.com/Studio/Repo');
    expect(router.push).not.toHaveBeenCalled();
  },
);

it.each(['models', 'workflows'] as const)(
  'navigates from %s with just the filename or workflow name after dismissal',
  async (resource) => {
    open(resource, 1);
    act(() =>
      tree.root
        .findAllByType(ItemRow)
        .find((row) => row.props.title !== 'Source details')!
        .props.onPress(),
    );
    expect(router.push).not.toHaveBeenCalled();
    await finish();
    const target =
      resource === 'models' ? { resource: 'workflows', open: 'Portrait' } : { resource: 'models', file: 'second.sft' };
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/environments/[id]/[resource]',
      params: { id: 'studio', ...target },
    });
  },
);

it('keeps the exact Hugging Face model open while retrying a failed size read and receiving its size', async () => {
  const url = 'https://huggingface.co/org/repo/resolve/main/first.sft';
  await store().updateEnvironment('studio', {
    models: [
      { ...model, url },
      { ...model, url, filename: 'second.sft' },
    ],
  });
  jest.mocked(readHuggingFaceSize).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(4096);
  open('models', 1);
  await act(async () => {});
  const retry = tree.root.findByType(Notice).props.action;
  expect(retry.label).toBe('Retry');
  await act(async () => retry.onPress());
  expect(readHuggingFaceSize).toHaveBeenCalledTimes(2);
  expect(property('Size').value).toBe(formatBytes(4096));
  expect(current().models[1].sizeBytes).toBe(4096);
  expect(current().models[0].sizeBytes).toBeUndefined();
  remove();
  await finish();
  expect(current().models.map((item) => item.filename)).toEqual(['first.sft']);
});

it('removes the intended row when the size arrives between Remove and the end of the animation', async () => {
  const [first, second] = current().models;
  open('models', 1);
  remove();
  act(() => {
    store().cacheModelSize('studio', second, 4096);
  });
  await finish();
  expect(current().models).toHaveLength(1);
  expect(current().models[0]).toBe(first);
  expect(showToast.error).not.toHaveBeenCalled();
});

it('shows links only in source details and returns to the same model without making a new request', async () => {
  open('models', 1);
  const sheet = () => tree.root.findAllByType(Sheet)[0].props;
  expect(sheet().title).toBe('Model');
  expect(property('Source').value).toBe('example.com');
  expect(tree.root.findAllByType(Property).some((p) => p.props.label === 'Download')).toBe(false);
  act(() =>
    tree.root
      .findAllByType(ItemRow)
      .find((row) => row.props.title === 'Source details')!
      .props.onPress(),
  );
  const source = tree.root.findAllByType(Sheet)[1];
  expect(source.props).toMatchObject({ title: 'Source details', open: true, stackBehavior: 'push' });
  expect(sheet().title).toBe('Model');
  expect(property('Download').action.value).toBe(model.url);
  expect(source.findAllByType(SheetOption)).toHaveLength(0);
  act(() => source.props.onClose());
  expect(tree.root.findAllByType(Sheet)[1].props.open).toBe(false);
  expect(onClose).not.toHaveBeenCalled();
  expect(property('Destination').value).toBe('models/loras');
  expect(readHuggingFaceSize).not.toHaveBeenCalled();
});

it('cancels a removal in place, then offers Undo only after confirmation and dismissal', async () => {
  const original = current();
  open('workflows', 1);
  requestRemove();
  act(() => confirm().onClose());
  act(() => confirm().onDismiss());
  expect(onClose).not.toHaveBeenCalled();
  expect(current()).toBe(original);
  remove();
  expect(onRemoved).not.toHaveBeenCalled();
  await finish();
  expect(onRemoved).toHaveBeenCalledTimes(1);
  expect(current().workflows).toEqual([original.workflows[0]]);
  await act(async () => onRemoved.mock.calls[0][0].undo());
  expect(current().workflows).toBe(original.workflows);
});
it('keeps example model details inspectable without a removal action', async () => {
  useEnvironmentStore.setState({ environments: [{ ...current(), exampleId: 'example' }] });
  open('models', 1);
  expect(property('Destination').value).toBe('models/loras');
  expect(tree.root.findAllByType(SheetOption)).toHaveLength(0);
});

it('removes the chosen occurrence of an identical extension and restores its exact position on undo', async () => {
  const first = 'https://github.com/Studio/One';
  const second = 'https://github.com/Studio/Two';
  await store().updateEnvironment('studio', { extensions: [first, second, first] });
  open('extensions', 2);
  remove();
  await finish();
  expect(current().extensions).toEqual([first, second]);
  await act(async () => onRemoved.mock.calls[0][0].undo());
  expect(current().extensions).toEqual([first, second, first]);
});

it('keeps all extensions when a duplicate is ambiguous after reordering during dismissal', async () => {
  const first = 'https://github.com/Studio/One';
  const second = 'https://github.com/Studio/Two';
  await store().updateEnvironment('studio', { extensions: [first, second, first] });
  open('extensions', 2);
  remove();
  await act(async () => store().updateEnvironment('studio', { extensions: [second, first, first] }));
  await finish();
  expect(current().extensions).toEqual([second, first, first]);
  expect(showToast.error).toHaveBeenCalledWith('Resource changed', expect.any(String));
  expect(onRemoved).not.toHaveBeenCalled();
});

it('shows what requires a model without leaking internal ids and routes only after leaving the sheet', async () => {
  await store().updateEnvironment('studio', {
    workflows: [{ ...workflow('missing.sft'), source: 'file', sourceFile: 'Cabin.json' }],
  });
  open('workflows', 0);
  expect(property('Source').value).toBe('Cabin.json');
  const item = tree.root.findByType(ItemRow).props;
  expect(item.meta.filter(Boolean)).toEqual(['Loader', 'Add model']);
  act(() => item.onPress());
  expect(router.push).not.toHaveBeenCalled();
  await finish();
  expect(router.push).toHaveBeenCalledWith({
    pathname: '/environments/[id]/[resource]',
    params: { id: 'studio', resource: 'models', file: 'missing.sft' },
  });
});
it('keeps ambiguous folders discoverable and promises no automatic choice', async () => {
  await store().updateEnvironment('studio', { models: [model, { ...model, type: 'loras' }] });
  open('workflows', 0);
  const item = tree.root.findByType(ItemRow).props;
  expect(item.meta.filter(Boolean)).toEqual(['Loader', 'Choose a file']);
  expect(item.chevron).toBe(true);
});

it('keeps repository details separate from opening the actual link, and closes the source if replaced', async () => {
  const url = 'https://github.com/cubiq/ComfyUI_essentials';
  await store().updateEnvironment('studio', { extensions: [url] });
  open('extensions', 0);
  const row = tree.root.findByType(ItemRow).props;
  expect(row).toMatchObject({
    flat: true,
    title: 'Repository',
    chevron: true,
    accessibilityLabel: 'Repository, cubiq/ComfyUI_essentials',
  });
  expect(tree.root.findAllByType(Sheet)[1].props.open).toBe(false);
  act(() => row.onPress());
  expect(tree.root.findAllByType(Sheet)[1].props).toMatchObject({ open: true, title: 'Repository' });
  expect(property('GitHub').action).toEqual({ kind: 'open', label: 'Open repository', value: url });
  expect(tree.root.findAllByType(Property).map((x) => x.props.label)).not.toContain('Download');
  await act(async () => {
    await store().updateEnvironment('studio', { extensions: [] });
  });
  expect(tree.root.findAllByType(Sheet)[1].props.open).toBe(false);
  expect(tree.root.findAllByType(Property)).toHaveLength(0);
});

it('exposes both actions for the original model without putting URLs on the repair row', async () => {
  const url = 'https://huggingface.co/Studio/Snow/resolve/main/snow.sft';
  await store().updateEnvironment('studio', { models: [{ ...model, url, sizeBytes: 1024 }] });
  open('models', 0);
  const row = tree.root.findByProps({ testID: 'resource-source' }).props;
  expect(row.title).toBe('Source details');
  act(() => row.onPress());
  expect(property('Model page').action).toEqual({
    kind: 'open',
    label: 'Open model page',
    value: 'https://huggingface.co/Studio/Snow',
  });
  expect(property('Download').action).toEqual({ kind: 'copy', label: 'Copy download link', value: url });
});

it('replaces Remove with Done as soon as a same-name model replaces the selected record', async () => {
  const [first, second] = current().models;
  open('models', 1);
  requestRemove();
  expect(confirm()).toMatchObject({ title: 'Remove resource?', subject: 'second.sft', confirmText: 'Remove' });
  await act(async () => store().updateEnvironment('studio', { models: [second, first] }));
  expect(confirm().onConfirm).toEqual(expect.any(Function));
  await act(async () => store().updateEnvironment('studio', { models: [{ ...second }, first] }));
  const replaced = current();
  expect(confirm()).toMatchObject({
    isOpen: true,
    title: 'Item changed',
    error: 'This item changed. Check the list before removing it.',
    cancelText: 'Done',
    onConfirm: null,
  });
  act(() => confirm().onClose());
  expect(onClose).not.toHaveBeenCalled();
  act(() => confirm().onDismiss());
  await finish();
  expect(current()).toBe(replaced);
  expect(onRemoved).not.toHaveBeenCalled();
  expect(showToast.error).not.toHaveBeenCalled();
});

it('stops offering removal when an identical extension at another position becomes ambiguous', async () => {
  const url = 'https://github.com/studio/one';
  await store().updateEnvironment('studio', { extensions: [url, url] });
  open('extensions', 1);
  requestRemove();
  await act(async () => store().updateEnvironment('studio', { extensions: [url] }));
  expect(confirm()).toMatchObject({ title: 'Item changed', onConfirm: null });
  expect(tree.root.findAllByType(SheetOption)).toHaveLength(0);
  expect(current().extensions).toEqual([url]);
});

it('shows types in the preview only to distinguish repeated node names', async () => {
  mockNodes = {
    state: 'ready',
    readAt: 0,
    nodes: [
      { title: 'Sharpen', classType: 'StudioSharp' },
      { title: 'Resize', classType: 'ResizeQuick' },
      { title: 'Resize', classType: 'ResizeFull' },
    ],
  };
  await store().updateEnvironment('studio', { extensions: ['https://github.com/studio/one'] });
  open('extensions', 0);
  expect(
    tree.root
      .findAllByType(ItemRow)
      .filter((n) => n.props.testID !== 'resource-source')
      .map((n) => n.props.meta),
  ).toEqual([undefined, ['ResizeQuick'], ['ResizeFull']]);
});
