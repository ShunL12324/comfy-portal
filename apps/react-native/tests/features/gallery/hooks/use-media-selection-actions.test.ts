import { createElement, useLayoutEffect } from 'react';
import { create, act, type ReactTestRenderer } from 'react-test-renderer';
import { useMediaSelection } from '@/features/gallery/hooks/use-media-selection';
import { useMediaSelectionActions } from '@/features/gallery/hooks/use-media-selection-actions';
import { MediaDeletionError } from '@/features/gallery/utils/media-deletion';
import { ensureSavePermission } from '@/features/gallery/components/media-viewer/use-media-viewer-actions';
import { saveToLibraryAsync } from '@/services/media-library';
import { showToast } from '@/utils/toast';

jest.mock('@/features/gallery/components/media-viewer/use-media-viewer-actions', () => ({
  ensureSavePermission: jest.fn(),
  useCanShare: () => true,
}));
jest.mock('@/services/media-library', () => ({ saveToLibraryAsync: jest.fn() }));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));

const ids = ['a', 'b', 'c'];
let renderer: ReactTestRenderer;
let selection: ReturnType<typeof useMediaSelection>;
let actions: ReturnType<typeof useMediaSelectionActions>;
const onDelete = jest.fn<Promise<void>, [string[], readonly string[]]>();

function Grid({
  visible = ids,
  collection = ids,
  paths = collection,
}: {
  visible?: string[];
  collection?: string[];
  paths?: string[];
}) {
  const current = useMediaSelection(visible, collection);
  const operations = useMediaSelectionActions(
    current,
    onDelete,
    collection.map((id, index) => ({ id, path: paths[index] })),
  );
  useLayoutEffect(() => {
    selection = current;
    actions = operations;
  }, [current, operations]);
  return null;
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(ensureSavePermission).mockResolvedValue(true);
  act(() => {
    renderer = create(createElement(Grid, {}));
  });
  act(() => selection.begin());
  act(() => selection.toggleAll());
});
afterEach(() => act(() => renderer.unmount()));

test('Select all and Deselect all change only the filter, deletion removes IDs from any filter', () => {
  act(() => renderer.update(createElement(Grid, { visible: ['a', 'c'] })));
  expect(selection.selected).toEqual(ids);
  act(() => selection.toggleAll());
  expect(selection.selected).toEqual(['b']);
  act(() => selection.toggleAll());
  expect(new Set(selection.selected)).toEqual(new Set(ids));
  act(() => renderer.update(createElement(Grid, { visible: [], collection: ['b'] })));
  expect(selection).toMatchObject({ selected: ['b'], hasVisibleItems: false });
  act(() => renderer.update(createElement(Grid, { visible: [], collection: [] })));
  expect(selection.active).toBe(false);
});

test('a repeated save tap starts one batch, and retry saves only failures', async () => {
  jest.mocked(saveToLibraryAsync).mockImplementation(async (uri) => {
    if (uri === 'b') throw new Error('disk full');
  });
  await act(async () => {
    actions.run('save');
    actions.run('save');
    actions.run('delete');
  });
  expect(actions).toMatchObject({ busy: null, confirming: null });
  expect(selection.selected).toEqual(['b']);
  expect(showToast.error).toHaveBeenCalledWith(
    'Saved 2 of 3 items to Photos',
    expect.stringContaining('still selected'),
  );
  jest.mocked(saveToLibraryAsync).mockResolvedValue(undefined);
  await act(async () => actions.run('save'));
  expect(jest.mocked(saveToLibraryAsync).mock.calls.map(([uri]) => uri)).toEqual(['a', 'b', 'c', 'b']);
  expect(selection.active).toBe(false);
});

test('declining access and failed permission checks keep the selection intact', async () => {
  jest.mocked(ensureSavePermission).mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('unavailable'));
  await act(async () => actions.run('save'));
  await act(async () => actions.run('save'));
  expect(actions.busy).toBeNull();
  expect(selection.selected).toEqual(ids);
  expect(saveToLibraryAsync).not.toHaveBeenCalled();
  expect(showToast.error).toHaveBeenCalledTimes(1);
});

test('a stale list after a partial delete still shows only the failed item for retry', async () => {
  onDelete.mockRejectedValueOnce(new MediaDeletionError(['b'])).mockResolvedValueOnce(undefined);
  act(() => actions.run('delete'));
  expect(actions.confirming).toBe(3);
  await act(async () => {
    await Promise.all([actions.confirmDelete(), actions.confirmDelete()]);
  });
  expect(onDelete.mock.calls).toEqual([[ids, ids]]);
  expect(actions).toMatchObject({ busy: null, confirming: 1, deleteError: 'One item could not be deleted.' });
  expect(selection.selected).toEqual(['b']);
  await act(async () => actions.confirmDelete());
  expect(onDelete.mock.calls).toEqual([
    [ids, ids],
    [['b'], ['b']],
  ]);
  expect(actions.confirming).toBeNull();
  expect(selection.active).toBe(false);
});

test('confirmation deletes exactly the original batch even if new items arrive', async () => {
  act(() => actions.run('delete'));
  const next = ['new', ...ids];
  act(() => renderer.update(createElement(Grid, { visible: next, collection: next })));
  act(() => selection.toggleAll());
  await act(async () => actions.confirmDelete());
  expect(onDelete.mock.calls).toEqual([[ids, ids]]);
});

test('a failed shared file counts both selected records and retries their original ids', async () => {
  const uri = 'shared.mp4';
  act(() => renderer.update(createElement(Grid, { paths: [uri, 'success', uri] })));
  onDelete.mockRejectedValueOnce(new MediaDeletionError([uri])).mockResolvedValueOnce(undefined);
  act(() => actions.run('delete'));
  await act(async () => actions.confirmDelete());
  expect(selection.selected).toEqual(['a', 'c']);
  expect(actions).toMatchObject({ confirming: 2, deleteError: '2 items could not be deleted.' });
  act(() => renderer.update(createElement(Grid, { collection: ['new', 'a', 'c'], paths: [uri, uri, uri] })));
  await act(async () => actions.confirmDelete());
  expect(onDelete.mock.calls).toEqual([
    [[uri, 'success', uri], ids],
    [
      [uri, uri],
      ['a', 'c'],
    ],
  ]);
});
