import { delayedUpload } from '../mock-upload-motion';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { Node } from '@/features/workflow/types';
import type { Server } from '@/features/server/types';
import { StyleSheet } from 'react-native';
import { showToast } from '@/utils/toast';
import { withTiming } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { UploadOverlay } from '@/features/comfy-node/components/node/common/upload-sheet';
import ServerVideoField from '@/features/comfy-node/components/node/common/server-video-field';
import ServerAudioField from '@/features/comfy-node/components/node/common/server-audio-field';

const mockPicker = jest.fn();
const mockUpload = jest.fn();
const mockForgetStill = jest.fn();
const onChange = jest.fn();
const aServer: Server = {
  id: 'A',
  host: 'a.invalid',
  port: 8188,
  status: 'online',
  name: 'A',
  token: 'test-a',
  useSSL: 'Always',
};
const bServer = { ...aServer, host: 'b.invalid', token: 'test-b', tokenSlot: 'next' };
let mockServer: Server | undefined;
let mockNode: Node;
const mockServers = () => ({ servers: mockServer ? [mockServer] : [] });
const mockUrl = jest.fn();
const mockFetch = jest.fn();
const mockProbe = jest.fn();
const mockStill = jest.fn();
const mockPlayer = jest.fn();
const destination = (_ssl: string, host: string, port: number, path: string) => 'https://' + host + ':' + port + path;
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockPicker() }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/components/ui/design-system/native-controls', () => ({ NativeSwitch: 'NativeSwitch' }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
// This suite inspects interactive overlays. The retained exit frame is checked in upload-sheet.test.tsx.
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ open, children }: any) => (open ? children : null),
}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/services/comfy-api', () => ({ uploadImage: (...args: unknown[]) => mockUpload(...args) }));
jest.mock('@/services/network', () => ({
  buildServerUrl: (...args: unknown[]) => mockUrl(...args),
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));
jest.mock('@/services/node-schema', () => ({ clearNodeSchemaCache: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
jest.mock('@/constants/icons', () => ({ Play: 'Play', X: 'X' }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: Object.assign((read: any) => read(mockServers()), {
    getState: () => mockServers(),
    subscribe: () => () => {},
  }),
}));
jest.mock('@/features/workflow/stores/workflow-store', () => ({
  useWorkflowStore: { getState: () => ({ workflow: [{ id: 'workflow', serverId: 'A', data: { '3': mockNode } }] }) },
}));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({ useVideoStill: (uri?: string) => mockStill(uri) }));
jest.mock('@/features/gallery/services/video-thumbnails', () => ({ forgetVideoStill: () => mockForgetStill() }));
jest.mock('@/features/gallery/components/media-tile', () => ({}));
jest.mock('@/features/gallery/components/media-viewer', () => ({ MediaViewer: 'Viewer' }));
jest.mock('@/features/generation/components/media-preview/media-badge', () => ({ MediaBadge: 'Badge' }));
jest.mock('@/features/comfy-node/services/audio-preview', () => ({
  subscribeAudioDurations: () => () => {},
  peekAudioDuration: () => undefined,
  probeAudioDuration: (uri: string) => mockProbe(uri),
  createAudioPlayback: (...args: unknown[]) => mockPlayer(...args),
  forgetAudioDuration: jest.fn(),
}));
jest.mock('@/features/comfy-node/components/node/common/media-source-sheet', () => ({
  MediaSourceSheet: 'MediaSources',
}));
jest.mock('@/features/comfy-node/components/node/common/server-image-picker', () => ({ ServerImagePicker: 'Picker' }));
jest.mock('@/features/comfy-node/components/node/common/sub-item', () => 'SubItem');
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'Transition' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  StateIcon: 'Icon',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Press' }));
jest.mock('@/components/ui/vstack', () => ({ VStack: 'Stack' }));

let tree: ReactTestRenderer | undefined;
async function render(kind: 'audio' | 'video', reduced: boolean, file = '') {
  jest.mocked(useMotionReduced).mockReturnValue(reduced);
  const Field = kind === 'audio' ? ServerAudioField : ServerVideoField;
  if (!tree || mockNode.inputs[kind] !== file)
    mockNode = { id: '3', class_type: 'Loader', inputs: { [kind]: file }, _meta: undefined };
  const field = (
    <Field
      serverId="A"
      workflowId="workflow"
      node={mockNode}
      title={kind}
      schema={null}
      inputKey={kind}
      onChange={onChange}
    />
  );
  await act(async () => {
    if (tree) tree.update(field);
    else tree = create(field);
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockServer = aServer;
  mockUrl.mockReset().mockImplementation(async (...args: Parameters<typeof destination>) => destination(...args));
  mockFetch.mockReset().mockResolvedValue({ status: 404 });
  mockStill.mockReset().mockImplementation((uri: string | undefined) => (uri ? 'file:///still.jpg' : undefined));
  mockPlayer.mockReset().mockImplementation(() => ({ play: jest.fn(), release: jest.fn(), pause: jest.fn() }));
  mockUpload.mockReset();
  mockPicker.mockReset();
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
});

test.each(['audio', 'video'] as const)(
  '%s upload follows live motion and stale progress cannot revive the canceled upload',
  async (kind) => {
    const name = kind === 'video' ? 'test.mp4' : 'test.wav';
    mockPicker.mockResolvedValue({ assets: [{ name, uri: 'file:///' + name }] });
    let done!: (value: { name: string }) => void;
    let fail!: (reason: Error) => void;
    const cancel = jest.fn(async () => fail(new Error('Upload canceled')));
    mockUpload.mockImplementation(() => ({
      cancel,
      promise: new Promise((resolve, reject) => {
        done = resolve;
        fail = reject;
      }),
    }));
    await render(kind, true);
    const pick = () => act(async () => tree!.root.findByProps({ title: 'Choose ' + kind }).props.onPick('files'));
    const overlay = () => tree!.root.findByType(UploadOverlay).props;
    const width = () => StyleSheet.flatten(overlay().progressStyle).read().transform[0].scaleX;
    await pick();
    const old = mockUpload.mock.calls[0][4];
    act(() => old(0.25));
    expect(width()).toBe(0.25);
    await render(kind, false);
    expect(withTiming).not.toHaveBeenCalled();
    act(() => old(0.75));
    expect(withTiming).toHaveBeenCalledWith(
      0.75,
      expect.objectContaining({ reduceMotion: 'never', duration: t.motion.progress }),
    );
    await act(async () => overlay().onCancel());
    expect(cancel).toHaveBeenCalledTimes(1);
    act(() => old(1));
    expect(tree!.root.findAllByType(UploadOverlay)).toHaveLength(0);
    await pick();
    expect(width()).toBe(0);
    act(() => old(1));
    expect(width()).toBe(0);
    act(() => mockUpload.mock.calls[1][4](0.1));
    expect(overlay().progress).toBe(0.1);
    expect(withTiming).toHaveBeenLastCalledWith(0.1, expect.objectContaining({ reduceMotion: 'never' }));
    await render(kind, true);
    act(() => mockUpload.mock.calls[1][4](0.8));
    expect(width()).toBe(0.8);
    expect(withTiming).toHaveBeenCalledTimes(2);
    await act(async () => done({ name }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(name);
  },
);

test('a cached video still keeps its source and instance when the live transition changes', async () => {
  await render('video', true, 'test.mp4');
  const poster = () => tree!.root.findByProps({ cachePolicy: 'memory-disk' });
  const initial = poster();
  expect(initial.props.transition).toBe(0);
  await render('video', false, 'test.mp4');
  expect(poster()).toBe(initial);
  expect(poster().props.transition).toBe(t.motion.base);
  await render('video', true, 'test.mp4');
  expect(poster().props.transition).toBe(0);
  expect(poster().props.source.uri).toBe('file:///still.jpg');
  expect(mockForgetStill).not.toHaveBeenCalled();
});

describe.each(['audio', 'video'] as const)('%s cancellation', (kind) => {
  test.each(['success', 'failure'] as const)(
    'late %s and a slow cancellation leave the replacement upload in charge',
    async (result) => {
      const a = delayedUpload();
      const b = delayedUpload();
      mockUpload.mockReturnValueOnce(a).mockReturnValueOnce(b);
      const suffix = kind === 'audio' ? 'wav' : 'mp4';
      const pick = (name: string) => {
        mockPicker.mockResolvedValueOnce({ assets: [{ name, uri: 'file:///' + name }] });
        return act(async () => tree!.root.findByProps({ title: 'Choose ' + kind }).props.onPick('files'));
      };
      const overlay = () => tree!.root.findByType(UploadOverlay).props;
      await render(kind, false);
      await pick('a.' + suffix);
      const oldCancel = overlay().onCancel;
      act(() => {
        void oldCancel();
      });
      expect(a.cancel).toHaveBeenCalledTimes(1);
      expect(tree!.root.findAllByType(UploadOverlay)).toHaveLength(0);
      await pick('b.' + suffix);
      expect(overlay().progress).toBe(0);
      act(() => mockUpload.mock.calls[1][4](0.43));
      act(() => {
        void oldCancel();
        mockUpload.mock.calls[0][4](0.99);
      });
      expect(b.cancel).not.toHaveBeenCalled();
      await act(async () => {
        if (result === 'success') a.succeed({ name: 'a.' + suffix, previewUrl: 'old' });
        else a.fail(new Error('stale transmission'));
      });
      expect(onChange).not.toHaveBeenCalled();
      expect(showToast.error).not.toHaveBeenCalled();
      expect(overlay().progress).toBe(0.43);
      await act(async () => {
        if (result === 'failure') a.stopFailed(new Error('already finished'));
        else a.stopped();
      });
      expect(overlay().progress).toBe(0.43);
      await act(async () => b.succeed({ name: 'b.' + suffix, previewUrl: 'current' }));
      expect(onChange.mock.calls).toEqual([['b.' + suffix]]);
    },
  );
});

test('a failed current upload still reports its own error once after a canceled one finishes late', async () => {
  const a = delayedUpload();
  const b = delayedUpload();
  mockUpload.mockReturnValueOnce(a).mockReturnValueOnce(b);
  mockPicker.mockResolvedValue({ assets: [{ name: 'sample.wav', uri: 'file:///sample.wav' }] });
  await render('audio', false);
  const pick = () => act(async () => tree!.root.findByProps({ title: 'Choose audio' }).props.onPick('files'));
  await pick();
  act(() => {
    void tree!.root.findByType(UploadOverlay).props.onCancel();
  });
  await pick();
  await act(async () => b.fail(new Error('offline')));
  await act(async () => {
    a.succeed({ name: 'old.wav', previewUrl: 'stale' });
    a.stopped();
  });
  expect(onChange).not.toHaveBeenCalled();
  expect(showToast.error).not.toHaveBeenCalled();
  const failure = tree!.root.findByType(UploadOverlay).props.transfer;
  expect(failure.phase).toBe('Upload failed');
  expect(failure.file.name).toBe('sample.wav');
  const c = delayedUpload();
  mockUpload.mockReturnValueOnce(c);
  await act(async () => {
    failure.retry();
    failure.retry();
  });
  expect(mockUpload).toHaveBeenCalledTimes(3);
  expect(tree!.root.findByType(UploadOverlay).props.transfer.phase).toBe('Uploading');
  await act(async () => c.succeed({ name: 'saved.wav', previewUrl: 'current' }));
  expect(onChange.mock.calls).toEqual([['saved.wav']]);
  expect(tree!.root.findAllByType(UploadOverlay)).toHaveLength(0);
});

describe.each(['audio', 'video'] as const)('%s ownership', (kind) => {
  const name = kind === 'audio' ? 'sound.wav' : 'clip.mp4';
  const localUri = 'file:///' + name;
  const pick = () => act(async () => tree!.root.findByProps({ title: 'Choose ' + kind }).props.onPick('files'));
  const requests = () =>
    (kind === 'audio' ? mockProbe : mockStill).mock.calls
      .map(([uri]) => uri)
      .filter(Boolean)
      .map((uri: string) => {
        const source = new URL(uri);
        return [source.hostname, source.searchParams.get('token')];
      });

  test('no audio probe, poster or player gets the previous address with new credentials', async () => {
    await render(kind, false, name);
    expect(requests()).toContainEqual(['a.invalid', 'test-a']);
    const play = tree!.root.findByProps({ accessibilityLabel: 'Play ' + name }).props.onPress;
    const pending: (() => void)[] = [];
    mockUrl.mockImplementation(async (...args: Parameters<typeof destination>) => {
      await new Promise<void>((resolve) => pending.push(resolve));
      return destination(...args);
    });
    mockServer = bServer;
    await render(kind, false, name);
    act(() => play());
    expect(mockPlayer).not.toHaveBeenCalled();
    expect(tree!.root.findAllByProps({ viewOnly: true })).toHaveLength(0);
    expect(requests()).not.toContainEqual(['a.invalid', 'test-b']);
    if (kind === 'video') expect(tree!.root.findAllByProps({ cachePolicy: 'memory-disk' })).toHaveLength(0);
    await act(async () => pending.splice(0).forEach((finish) => finish()));
    expect(requests()).toContainEqual(['b.invalid', 'test-b']);
    expect(
      mockFetch.mock.calls.every(
        ([url, token]) => new URL(url).hostname === (token === 'test-a' ? 'a.invalid' : 'b.invalid'),
      ),
    ).toBe(true);
    const count = requests().length;
    mockServer = undefined;
    await render(kind, false, name);
    expect(requests()).toHaveLength(count);
  });

  test.each(['moved', 'replaced token', 'A → B → A', 'deleted', 'manually changed', 'unmounted'])(
    'an earlier transfer cannot write after the target was %s',
    async (change) => {
      const request = delayedUpload();
      mockUpload.mockReturnValueOnce(request);
      mockPicker.mockResolvedValueOnce({ assets: [{ name, uri: localUri }] });
      await render(kind, false);
      await pick();
      expect(mockUpload).toHaveBeenCalledTimes(1);
      if (change === 'moved') mockServer = bServer;
      if (change === 'replaced token') mockServer = { ...aServer, token: 'test-c' };
      if (change === 'A → B → A') {
        mockServer = bServer;
        mockServer = { ...aServer, tokenSlot: 'back' };
      }
      if (change === 'deleted') mockServer = undefined;
      if (change === 'manually changed') mockNode = { ...mockNode, inputs: { [kind]: 'manual.' + name } };
      if (change === 'unmounted') act(() => tree!.unmount());
      await act(async () => request.succeed({ name, previewUrl: 'late' }));
      expect(onChange).not.toHaveBeenCalled();
      expect(showToast.error).not.toHaveBeenCalled();
    },
  );

  test('a file picker that outlives the address cannot start a transfer', async () => {
    let finish!: () => void;
    mockPicker.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ assets: [{ name, uri: localUri }] });
      }),
    );
    await render(kind, false);
    await pick();
    mockServer = bServer;
    await act(async () => finish());
    expect(mockUpload).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  test('a rename preserves an upload and its local preview, but a different connection loses that preview', async () => {
    const request = delayedUpload();
    mockUpload.mockReturnValueOnce(request);
    mockPicker.mockResolvedValueOnce({ assets: [{ name, uri: localUri }] });
    await render(kind, false);
    await pick();
    mockServer = { ...aServer, name: 'Renamed' };
    await render(kind, false);
    await act(async () => request.succeed({ name, previewUrl: 'ok' }));
    expect(onChange.mock.calls).toEqual([[name]]);
    await render(kind, false, name);
    const source = kind === 'audio' ? mockProbe : mockStill;
    expect(source).toHaveBeenLastCalledWith(localUri);
    mockServer = bServer;
    await render(kind, false, name);
    expect(source).toHaveBeenLastCalledWith(expect.stringContaining('b.invalid'));
  });
});

test('a late metadata probe cannot change the duration or poster of a same-name replacement', async () => {
  let end!: () => void;
  const info = (duration: number) => ({ status: 200, json: async () => ({ source: { duration, fps: 24 } }) });
  mockFetch
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          end = () => resolve(info(11));
        }),
    )
    .mockResolvedValueOnce(info(22));
  mockStill.mockImplementation((uri?: string) =>
    uri ? (uri.includes('test-a') ? 'file:///A.jpg' : 'file:///B.jpg') : undefined,
  );
  await render('video', false, 'same.mp4');
  expect(tree!.root.findByProps({ cachePolicy: 'memory-disk' }).props.source.uri).toBe('file:///A.jpg');
  mockServer = { ...aServer, token: 'test-b' };
  await render('video', false, 'same.mp4');
  const check = () => {
    expect(tree!.root.findByProps({ cachePolicy: 'memory-disk' }).props.source.uri).toBe('file:///B.jpg');
    expect(tree!.root.findByProps({ children: '0:22' })).toBeDefined();
  };
  check();
  await act(async () => end());
  await render('video', true, 'same.mp4');
  check();
});
