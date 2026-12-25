import { delayedUpload } from '../../mock-upload-motion';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { showToast } from '@/utils/toast';
import { withTiming } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { stageSharedImage } from '@/features/quick-action/services/shared-image';
import LoadImage from '@/features/comfy-node/components/node/types/base/load-image';
import type { Node } from '@/features/workflow/types';

const action = { id: 'share', serverId: 'A', workflowId: 'workflow', targetNodeId: '12', name: 'Input', createdAt: 1 };
const server = { id: 'A', host: 'studio.local', port: 8188, useSSL: 'Auto', token: 'demo' };
const node: Node = { id: '12', class_type: 'LoadImage', inputs: { image: '' }, _meta: undefined };
let mockNode = node;
let mockServer = server;
let mockId = 0;
const mockUpdate = jest.fn();
const mockUpload = jest.fn();
const mockInfo = jest.fn();
const mockRenderImage = jest.fn();
const mockResolveView = jest.fn();
const mockPick = jest.fn();
const mockWorkflow = () => ({
  workflow: [{ id: 'workflow', serverId: 'A', data: { '12': mockNode } }],
  updateNodeInput: mockUpdate,
});
const mockServers = () => ({ servers: [mockServer] });
const mockQuick = () => ({ actions: [action] });

jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: Object.assign((read: any) => read(mockServers()), { getState: () => mockServers() }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: Object.assign((read: any) => read(mockWorkflow()), { getState: () => mockWorkflow() }),
}));
jest.mock('@/features/quick-action/stores/quick-action-store', () => ({
  useQuickActionStore: Object.assign((read: any) => read(mockQuick()), { getState: () => mockQuick() }),
}));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => String(++mockId) }));
jest.mock('@/utils/toast', () => ({
  showToast: { info: (...args: unknown[]) => mockInfo(...args), error: jest.fn() },
}));
jest.mock('@/services/comfy-api', () => ({ uploadImage: (...args: unknown[]) => mockUpload(...args) }));
jest.mock('@/services/network', () => ({ buildServerUrl: (...args: unknown[]) => mockResolveView(...args) }));
jest.mock('@/hooks/use-node-schema', () => ({ useNodeSchema: () => null }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  StateIcon: 'Icon',
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Press' }));
jest.mock('@/components/ui/vstack', () => ({ VStack: 'Stack' }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/components/ui/design-system/native-controls', () => ({ NativeSwitch: 'NativeSwitch' }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: 'Viewer' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: ({ children }: any) => children ?? null }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockPick() }));
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: () => ({ renderAsync: () => mockRenderImage() }) },
  SaveFormat: { JPEG: 'jpeg' },
}));
jest.mock('@/features/comfy-node/components/node/common/base-node', () => 'BaseNode');
jest.mock('@/features/comfy-node/components/node/common/media-source-sheet', () => ({
  MediaSourceSheet: 'MediaSources',
}));
jest.mock('@/features/comfy-node/components/node/common/server-image-picker', () => ({ ServerImagePicker: 'Picker' }));
jest.mock('@/features/comfy-node/components/node/common/sub-item', () => 'SubItem');

const rendered = { saveAsync: async () => ({ uri: 'file:///normalized.jpg' }) };
const uri = 'file:///share/same.png';
const views: ReactTestRenderer[] = [];
async function mount(sharedImageId?: string, extras = {}) {
  await act(async () => {
    views.push(
      create(
        <LoadImage serverId="A" workflowId="workflow" node={mockNode} sharedImageId={sharedImageId} {...extras} />,
      ),
    );
  });
}
async function finish() {
  await act(async () => {
    jest.advanceTimersByTime(500);
  });
}
beforeEach(() => {
  jest.useFakeTimers();
  jest.mocked(useMotionReduced).mockReturnValue(true);
  jest.mocked(withTiming).mockClear();
  mockNode = node;
  mockServer = server;
  mockUpload.mockReset().mockImplementation(() => ({
    promise: Promise.resolve({ previewUrl: 'preview', name: 'from-photos.jpg' }),
    cancel: jest.fn(),
  }));
  mockRenderImage.mockReset().mockResolvedValue(rendered);
  mockResolveView.mockReset().mockImplementation(async (_ssl, host) => 'https://' + host + '/view');
  mockPick.mockReset();
  mockUpdate.mockClear();
  mockInfo.mockClear();
  jest.mocked(showToast.error).mockClear();
});
afterEach(() => {
  act(() => views.splice(0).forEach((view) => view.unmount()));
  jest.useRealTimers();
});

test('the system handoff is one-time even on remount, but a new share of the same URI uploads again', async () => {
  const id = stageSharedImage(action, uri);
  await mount(id);
  await finish();
  await mount(id);
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockInfo).not.toHaveBeenCalled();
  await mount(stageSharedImage(action, uri));
  await finish();
  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(mockUpdate).toHaveBeenCalledTimes(2);
  expect(mockUpdate).toHaveBeenCalledWith('workflow', '12', 'image', 'from-photos.jpg');
});
test('a URI in a link is inert and invalid IDs prompt a reshare', async () => {
  await mount(undefined, { sharedImageUri: uri });
  expect(mockInfo).not.toHaveBeenCalled();
  await mount('expired');
  expect(mockInfo).toHaveBeenCalledWith('Image share expired', expect.stringContaining('again'));
  expect(mockUpload).not.toHaveBeenCalled();
});
test('a now-linked image is not an upload destination', async () => {
  mockNode = { ...node, inputs: { image: ['7', 0] } };
  await mount(stageSharedImage(action, uri));
  expect(mockRenderImage).not.toHaveBeenCalled();
  expect(mockUpload).not.toHaveBeenCalled();
});
test.each(['host', 'token', 'node'])('changing %s while transcoding prevents sending the file', async (change) => {
  let complete!: (value: typeof rendered) => void;
  mockRenderImage.mockReturnValueOnce(
    new Promise((resolve) => {
      complete = resolve;
    }),
  );
  await mount(stageSharedImage(action, uri));
  if (change === 'node') mockNode = { ...node, class_type: 'KSampler' };
  else mockServer = { ...server, [change]: 'different' };
  await act(async () => {
    complete(rendered);
  });
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
});
test.each(['host', 'image'])('changing %s during the final delay keeps the user’s choice', async (change) => {
  await mount(stageSharedImage(action, uri));
  expect(mockUpload).toHaveBeenCalledTimes(1);
  if (change === 'image') mockNode = { ...node, inputs: { image: 'manual.png' } };
  else mockServer = { ...server, host: 'new.local' };
  await finish();
  expect(mockUpdate).not.toHaveBeenCalled();
});
test('a second upload takes precedence while the old request is returning', async () => {
  let completed!: (value: { name: string; previewUrl: string }) => void;
  mockUpload.mockReturnValueOnce({
    promise: new Promise((resolve) => {
      completed = resolve;
    }),
    cancel: jest.fn(),
  });
  await mount(stageSharedImage(action, uri));
  await mount(stageSharedImage(action, 'file:///share/new.png'));
  await finish();
  await act(async () => {
    completed({ name: 'old.png', previewUrl: 'old' });
  });
  await finish();
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledWith('workflow', '12', 'image', 'from-photos.jpg');
});

test('live upload motion can recover from a reduced launch, snap back and restart from zero after cancel', async () => {
  let reject!: (error: Error) => void;
  const cancel = jest.fn(async () => reject(new Error('Upload canceled')));
  mockUpload.mockReturnValueOnce({
    promise: new Promise((_resolve, fail) => {
      reject = fail;
    }),
    cancel,
  });
  const id = stageSharedImage(action, uri);
  await mount(id);
  const tree = views[0];
  const width = () =>
    StyleSheet.flatten(tree.root.findByProps({ testID: 'image-upload-progress' }).props.style).read().transform[0]
      .scaleX;
  const update = async (reduced: boolean, sharedImageId = id) => {
    jest.mocked(useMotionReduced).mockReturnValue(reduced);
    await act(async () => {
      tree.update(<LoadImage serverId="A" workflowId="workflow" node={mockNode} sharedImageId={sharedImageId} />);
    });
  };
  const report = mockUpload.mock.calls[0][4];
  act(() => report(0.2));
  expect(width()).toBe(0.2);
  await update(false);
  expect(withTiming).not.toHaveBeenCalled();
  act(() => report(0.6));
  expect(withTiming).toHaveBeenCalledWith(
    0.6,
    expect.objectContaining({ duration: t.motion.progress, reduceMotion: 'never' }),
  );
  await update(true);
  act(() => report(0.8));
  expect(width()).toBe(0.8);
  expect(withTiming).toHaveBeenCalledTimes(1);
  await act(async () => tree.root.findByProps({ label: 'Cancel upload' }).props.onPress());
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({ testID: 'image-upload-progress' })).toHaveLength(0);

  await update(false, stageSharedImage(action, 'file:///share/next.png'));
  expect(mockUpload).toHaveBeenCalledTimes(2);
  expect(width()).toBe(0);
  act(() => report(0.95));
  expect(width()).toBe(0);
  act(() => mockUpload.mock.calls[1][4](0.1));
  expect(withTiming).toHaveBeenLastCalledWith(0.1, expect.objectContaining({ reduceMotion: 'never' }));
  await finish();
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

test.each(['success', 'failure'] as const)(
  'late image %s and delayed cancellation cannot replace the next image or clear its controls',
  async (result) => {
    const a = delayedUpload();
    const b = delayedUpload();
    mockUpload.mockReturnValueOnce(a).mockReturnValueOnce(b);
    await mount(stageSharedImage(action, uri));
    const tree = views[0];
    const oldCancel = tree.root.findByProps({ label: 'Cancel upload' }).props.onPress;
    act(() => {
      void oldCancel();
    });
    expect(tree.root.findAllByProps({ testID: 'image-upload-progress' })).toHaveLength(0);
    const next = stageSharedImage(action, 'file:///share/next.png');
    await act(async () => {
      tree.update(<LoadImage serverId="A" workflowId="workflow" node={mockNode} sharedImageId={next} />);
    });
    expect(a.cancel).toHaveBeenCalledTimes(1);
    expect(mockUpload).toHaveBeenCalledTimes(2);
    const width = () =>
      StyleSheet.flatten(tree.root.findByProps({ testID: 'image-upload-progress' }).props.style).read().transform[0]
        .scaleX;
    expect(width()).toBe(0);
    act(() => mockUpload.mock.calls[1][4](0.43));
    act(() => {
      void oldCancel();
      mockUpload.mock.calls[0][4](0.99);
    });
    await act(async () => {
      if (result === 'success') a.succeed({ name: 'a.jpg', previewUrl: 'old' });
      else a.fail(new Error('stale transmission'));
    });
    await finish();
    expect(mockInfo).not.toHaveBeenCalled();
    expect(showToast.error).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(width()).toBe(0.43);
    await act(async () => {
      if (result === 'failure') a.stopFailed(new Error('already finished'));
      else a.stopped();
    });
    expect(b.cancel).not.toHaveBeenCalled();
    expect(width()).toBe(0.43);
    await act(async () => b.succeed({ name: 'b.jpg', previewUrl: 'current' }));
    await finish();
    expect(mockUpdate.mock.calls).toEqual([['workflow', '12', 'image', 'b.jpg']]);
    expect(tree.root.findByProps({ cachePolicy: 'memory-disk' }).props.source.uri).toBe('current');
  },
);

test('cancel during image conversion keeps a later upload in control and never sends the canceled image', async () => {
  let finishConversion!: (value: typeof rendered) => void;
  mockRenderImage.mockReturnValueOnce(
    new Promise((resolve) => {
      finishConversion = resolve;
    }),
  );
  await mount(stageSharedImage(action, uri));
  const tree = views[0];
  const previous = tree.root.findByProps({ label: 'Cancel upload' }).props.onPress;
  await act(async () => previous());
  const b = delayedUpload();
  mockUpload.mockReturnValueOnce(b);
  const id = stageSharedImage(action, 'file:///share/new.png');
  await act(async () => {
    tree.update(<LoadImage serverId="A" workflowId="workflow" node={mockNode} sharedImageId={id} />);
  });
  await act(async () => finishConversion(rendered));
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockUpload.mock.calls[0][1]).toBe('new.jpg');
  expect(mockInfo).not.toHaveBeenCalled();
  expect(tree.root.findAllByProps({ label: 'Cancel upload' })).toHaveLength(1);
  await act(async () => b.succeed({ name: 'new.jpg', previewUrl: 'current' }));
  await finish();
  expect(mockUpdate.mock.calls).toEqual([['workflow', '12', 'image', 'new.jpg']]);
});

test('a share survives an actual unmount while transcoding and is consumed exactly once', async () => {
  let release!: (image: typeof rendered) => void;
  mockRenderImage.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const id = stageSharedImage(action, uri);
  await mount(id);
  act(() => views.pop()!.unmount());
  await mount(id);
  expect(mockRenderImage).toHaveBeenCalledTimes(1);
  expect(mockUpload).not.toHaveBeenCalled();
  await act(async () => release(rendered));
  await finish();
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(mockUpdate.mock.calls).toEqual([['workflow', '12', 'image', 'from-photos.jpg']]);
  expect(mockInfo).not.toHaveBeenCalled();
});

test('the image field discards the last preview immediately and drops stale address resolutions', async () => {
  mockNode = { ...node, inputs: { image: 'same.png' } };
  mockServer = { ...server, host: 'a.invalid' };
  await mount();
  const tree = views[0];
  const update = () =>
    act(async () => {
      tree.update(<LoadImage serverId="A" workflowId="workflow" node={mockNode} />);
    });
  const images = () =>
    tree.root.findAllByProps({ cachePolicy: 'memory-disk' }).map((item) => {
      const url = new URL(item.props.source.uri);
      return [url.hostname, url.searchParams.get('token')];
    });
  expect(images()).toEqual([['a.invalid', server.token]]);
  let release!: (url: string) => void;
  mockResolveView.mockReturnValueOnce(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  mockServer = { ...server, host: 'b.invalid', token: 'test-b' };
  await update();
  expect(images()).toEqual([]);
  mockServer = { ...server, host: 'c.invalid', token: 'test-c' };
  await update();
  expect(images()).toEqual([['c.invalid', 'test-c']]);
  await act(async () => release('https://b.invalid/view'));
  expect(images()).toEqual([['c.invalid', 'test-c']]);
});

test('an interactive picker cannot replace a manual edit when it returns', async () => {
  let release!: () => void;
  mockPick.mockReturnValue(
    new Promise((resolve) => {
      release = () => resolve({ assets: [{ name: 'pick.png', uri }] });
    }),
  );
  await mount();
  await act(async () => views[0].root.findByProps({ title: 'Choose image' }).props.onPick('files'));
  mockNode = { ...node, inputs: { image: 'manual.png' } };
  await act(async () => release());
  expect(mockRenderImage).not.toHaveBeenCalled();
  expect(mockUpload).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
});

test('manual edits revoke the transport guard even between conversion and the native request', async () => {
  const request = delayedUpload();
  mockUpload.mockReturnValueOnce(request);
  await mount(stageSharedImage(action, uri));
  const guard = mockUpload.mock.calls[0][5];
  expect(guard()).toBe(true);
  mockNode = { ...node, inputs: { image: 'manual.png' } };
  expect(guard()).toBe(false);
  await act(async () => request.succeed({ name: 'old.png', previewUrl: 'stale' }));
  await finish();
  expect(mockUpdate).not.toHaveBeenCalled();
});
