import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { IncomingFileSheet } from '@/features/quick-action/components/incoming-file-sheet';
import { classifyFile, closeFile, incomingFile, receiveFile } from '@/features/quick-action/services/incoming-file';
import type { ResolvedSharePayload } from 'expo-sharing';

jest.mock('@/features/server/components/add-server-modal', () => ({ AddServerModal: 'Add' }));
jest.mock('@/features/workflow/components/import-workflow-modal', () => ({ ImportWorkflowModal: 'Import' }));
jest.mock('@/features/quick-action/services/shared-image', () => ({ invalidateDelivery: jest.fn() }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: Object.assign((fn: any) => fn({ servers: mockServers }), {
    getState: () => ({ servers: mockServers }),
  }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: Object.assign((fn: any) => fn({ workflow: mockWorkflows }), {
    getState: () => ({ workflow: mockWorkflows }),
  }),
}));
jest.mock('@/features/workflow/stores/studio-store', () => ({
  studioConnection: (servers: any[]) => servers[0],
  useStudioStore: { getState: () => ({}) },
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  Row: 'Row',
  StateIcon: 'Icon',
  useDesign: () => ({}),
}));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-file-system', () => ({
  File: class {
    text = mockRead;
  },
}));
let mockId = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => String(++mockId) }));

const server = { id: 'A', name: 'Studio', host: 'studio.local', port: 8188, useSSL: 'Auto' };
const node = { id: '10', class_type: 'LoadImage', inputs: { image: 'old.png' } };
const alternate = { ...node, id: '12' };
const graph = { ...{ '10': node, '12': alternate }, '2': { ...node, id: '2', inputs: { image: ['1', 0] } } };
const record = { id: 'one', serverId: 'A', name: 'Cabin', data: graph };
let mockServers = [server];
let mockWorkflows = [record];
const mockRead = jest.fn();
let tree: ReactTestRenderer;
const open = jest.fn(() => true);
const image = { kind: 'image', uri: 'file:///local/file.jpg', name: 'file.jpg' } as const;
const workflow = { kind: 'workflow', uri: 'file:///local/Coast.Json', name: 'Coast.Json' } as const;
function mount(file: Parameters<typeof receiveFile>[0] = image) {
  receiveFile(file);
  act(() => {
    tree = create(<IncomingFileSheet file={incomingFile()!} open={open} />);
  });
}
const sheet = () => tree.root.findByType('Sheet' as any).props;
const choose = (id: string) =>
  act(() => {
    tree.root.findByProps({ testID: 'share-choice-' + id }).props.onPress();
  });
const accept = () =>
  act(async () => {
    tree.root.findByProps({ testID: 'accept-shared-file' }).props.onPress();
  });
const dismiss = () =>
  act(() => {
    sheet().onDismiss();
  });
beforeEach(() => {
  mockRead.mockReset();
  open.mockClear();
  mockServers = [server, { ...server, id: 'B' }];
  mockWorkflows = [
    record,
    { ...record, id: 'two', serverId: 'B' },
    {
      ...record,
      id: 'empty',
      data: { ...graph, '10': { ...node, class_type: 'SaveImage' }, '12': { ...alternate, class_type: 'SaveImage' } },
    },
  ];
});
afterEach(() => {
  if (tree) act(() => tree.unmount());
  const file = incomingFile();
  if (file) closeFile(file);
});
test('an image goes only to the chosen unlinked input on dismissal', async () => {
  mount();
  choose('workflow');
  for (const id of ['two', 'empty']) expect(tree.root.findAllByProps({ testID: 'share-choice-' + id })).toHaveLength(0);
  choose('one');
  choose('input');
  expect(tree.root.findAllByProps({ testID: 'share-choice-2' })).toHaveLength(0);
  choose('12');
  await accept();
  expect(open).not.toHaveBeenCalled();
  dismiss();
  expect(open.mock.calls).toEqual([[{ serverId: 'A', workflowId: 'one', targetNodeId: '12' }]]);
  expect(mockRead).not.toHaveBeenCalled();
});
test.each(['moved endpoint', 'different node', 'deleted source', 'new share'])(
  'manual image handoff stops after %s',
  async (change) => {
    let available = true;
    mount({ ...image, source: () => available });
    choose('workflow');
    choose('one');
    choose('input');
    choose('10');
    await accept();
    if (change === 'moved endpoint') mockServers[0] = { ...server, port: 8888 };
    if (change === 'different node') mockWorkflows[0] = { ...record, data: { ...graph, '10': { ...node } } };
    if (change === 'deleted source') available = false;
    if (change === 'new share') receiveFile(workflow);
    dismiss();
    expect(open).not.toHaveBeenCalled();
    if (change === 'new share') expect(incomingFile()?.name).toBe('Coast.Json');
    else expect(sheet().open).toBe(true);
  },
);
test('changing servers clears the previous workflow and input even with identical names', async () => {
  mount();
  choose('workflow');
  choose('one');
  choose('input');
  choose('12');
  choose('connection');
  choose('B');
  expect(tree.root.findByProps({ testID: 'accept-shared-file' }).props.disabled).toBe(true);
  choose('workflow');
  choose('two');
  choose('input');
  choose('10');
  await accept();
  dismiss();
  expect(open.mock.calls).toEqual([[{ serverId: 'B', workflowId: 'two', targetNodeId: '10' }]]);
});
test('JSON is read only after review, confirmed separately, and remains bound to the reviewed destination', async () => {
  mount(workflow);
  expect(mockRead).not.toHaveBeenCalled();
  mockRead.mockResolvedValueOnce('not JSON').mockResolvedValueOnce(JSON.stringify({ '10': node }));
  await accept();
  expect(sheet().open).toBe(true);
  await accept();
  dismiss();
  const props = tree.root.findByType('Import' as any).props;
  expect(props.shared).toMatchObject({ name: 'Coast', graph: { '10': node } });
  expect(props.shared.current()).toBe(true);
  mockServers[0] = { ...server, port: 8888 };
  expect(props.shared.current()).toBe(false);
  expect(open).not.toHaveBeenCalled();
});
test('superseded file reads cannot replace or dismiss a later delivery', async () => {
  let complete!: (value: string) => void;
  mockRead.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      complete = resolve;
    }),
  );
  mount(workflow);
  await accept();
  receiveFile(image);
  await act(async () => complete(JSON.stringify({ '10': node })));
  dismiss();
  expect(tree.root.findAllByType('Import' as any)).toHaveLength(0);
  expect(incomingFile()?.name).toEqual(image.name);
});
test('only typed local sources qualify, with a display name stripped of paths and query parameters', () => {
  const check = (contentType: string, contentUri: string, mimeType = '') =>
    classifyFile({ contentType, contentUri, mimeType } as ResolvedSharePayload);
  expect(check('file', 'content://files/picture%20A.png?x=hidden', 'image/png')).toMatchObject({
    kind: 'image',
    name: 'picture A.png',
  });
  expect(check('file', 'file:///tmp/Coast.JSON')).toMatchObject({ kind: 'workflow' });
  expect(check('file', 'content://files/42', 'application/json')).toMatchObject({ kind: 'workflow' });
  expect(check('image', 'https://example.org/photo.png')).toEqual({ kind: 'unsupported', uri: '', name: 'File' });
  expect(check('text', 'file:///any.json')).toMatchObject({ kind: 'unsupported', uri: '' });
  expect(check('file', 'file:///any.zip')).toMatchObject({ kind: 'unsupported', uri: '' });
});
