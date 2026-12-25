import { createRef, Suspense } from 'react';
import { ToolLoopAgent } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { Platform } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AdaptiveTextInput } from '@/components/self-ui/adaptive-sheet-components';
import { Sheet } from '@/components/ui/design-system/overlays';
import { MenuAction } from '@/components/ui/design-system/popover-menu';
import { ChatInput, type ChatInputHandle } from '@/features/ai-assistant/components/agent-chat/chat-input';
import { AttachmentTray } from '@/features/ai-assistant/components/agent-chat/attachment-tiles';
import { GalleryPickerSheet } from '@/features/ai-assistant/components/agent-chat/gallery-picker-sheet';
import { MAX_ATTACHMENTS, attachmentBytes, type Attachment } from '@/features/ai-assistant/attachments';
import { chatRuntime, disposeChatRuntime } from '@/features/ai-assistant/chat-runtime';
import { AGENT_SCOPE } from '@/features/ai-assistant/conversations';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { shellAttachments } from '@/features/agent/uploads';
import { showToast } from '@/utils/toast';

jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({ AdaptiveTextInput: 'Input' }));
jest.mock('@/components/ui/design-system/glass', () => ({ GlassSurface: 'GlassSurface' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ Sheet: 'Sheet' }));
jest.mock('@/components/ui/design-system/popover-menu', () => ({
  AnchoredMenu: 'Menu',
  MenuAction: 'MenuAction',
  MenuSeparator: 'Separator',
  TriggerMenu: 'TriggerMenu',
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/features/gallery/stores/media-store', () => ({ useMediaStore: () => 10 }));
jest.mock('@/features/ai-assistant/components/agent-chat/gallery-picker-sheet', () => ({
  GalleryPickerSheet: 'Picker',
}));
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), info: jest.fn() } }));

const mockDisk = new Map<string, string>();
const mockRemoved: string[] = [];
const mockRead = jest.fn<Promise<void>, [string]>();
const mockCopy = jest.fn<Promise<void>, [string, string]>();
const mockUpload = jest.fn<Promise<string[]>, [{ name: string; bytes: Uint8Array }[]]>();
const mockDocuments = jest.fn();
let mockSerial = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'copy-' + ++mockSerial }));
jest.mock('@/features/agent/agent', () => ({ agentShell: async () => ({ upload: mockUpload }) }));
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockDocuments() }));
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
  requestCameraPermissionsAsync: async () => ({ granted: true }),
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'file:///gallery/original.jpg', fileName: 'original.jpg' }],
  }),
  launchCameraAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'file:///gallery/other.jpg', fileName: 'other.jpg' }],
  }),
}));
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: {
    manipulate: (uri: string) => ({
      renderAsync: async () => ({
        width: 20,
        height: 20,
        saveAsync: async () => ({ uri }),
      }),
    }),
  },
  SaveFormat: { JPEG: 'jpeg' },
}));
jest.mock('expo-file-system', () => {
  class Directory {
    uri: string;
    exists = true;
    constructor(parent: { uri: string }, name: string) {
      this.uri = parent.uri + name + '/';
    }
  }
  class File {
    uri: string;
    constructor(base: string | Directory, ...args: string[]) {
      this.uri = typeof base === 'string' ? base : base.uri + args.join('/');
    }
    get exists() {
      return mockDisk.has(this.uri);
    }
    get size() {
      return mockDisk.get(this.uri)?.length;
    }
    create() {
      if (this.exists) throw new Error('file already exists');
      mockDisk.set(this.uri, '');
    }
    async copy(to: File, options?: { overwrite?: boolean }) {
      if (!this.exists || (to.exists && !options?.overwrite)) throw new Error('copy refused');
      mockDisk.set(to.uri, mockDisk.get(this.uri)!);
      await mockCopy(this.uri, to.uri);
    }
    delete() {
      mockRemoved.push(this.uri);
      mockDisk.delete(this.uri);
    }
    async bytes() {
      await mockRead(this.uri);
      if (!this.exists) throw new Error('missing file');
      return new TextEncoder().encode(mockDisk.get(this.uri)!);
    }
    async base64() {
      return btoa(mockDisk.get(this.uri)!);
    }
  }
  return { Directory, File, Paths: { document: { uri: 'file:///doc/' } } };
});
const directory = 'file:///doc/chat-attachments/';
const photo = 'file:///gallery/original.jpg';
const other = 'file:///gallery/other.jpg';
const document = 'file:///picker/input.json';
const old = directory + 'original.jpg';
const unknown = directory + 'unrelated.bin';
const originals = [photo, other, document, old, unknown];
const copies = () => [...mockDisk.keys()].filter((uri) => !originals.includes(uri));
const send = jest.fn<Promise<boolean>, [string, Attachment[]]>();
const ref = createRef<ChatInputHandle>();
let tree: ReactTestRenderer | undefined;
function mount(onSend = send, busy = false) {
  const input = (
    <ChatInput ref={ref} inboxKey="agent:sample" attachments onShowIdeas={jest.fn()} onSend={onSend} isBusy={busy} />
  );
  act(() => {
    if (tree) tree.update(input);
    else tree = create(input);
  });
}
function unmount() {
  act(() => tree?.unmount());
  tree = undefined;
}
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}
async function pickFrom(label: string) {
  act(() => tree!.root.findAll(({ props }) => props.accessibilityLabel?.startsWith('Add photos'))[0].props.onPress());
  act(() =>
    tree!.root
      .findAllByType(MenuAction)
      .find((item) => item.props.label === label)!
      .props.onPress(),
  );
  await act(async () => {
    tree!.root.findByType(Sheet).props.onDismiss();
  });
}
const picker = () => tree!.root.findByType(GalleryPickerSheet).props;
const attach = async (...paths: string[]) => {
  await act(async () => {
    picker().onPick(paths.map((path, id) => ({ id: String(id), path })));
  });
};
const tray = (): Attachment[] => tree!.root.findAllByType(AttachmentTray)[0]?.props.attachments ?? [];
const remove = () =>
  tree!.root.findAll(
    ({ props }) => props.accessibilityRole === 'button' && props.accessibilityLabel?.startsWith('Remove '),
    { deep: false },
  );
const submit = (): (() => Promise<void>) => tree!.root.findByType(AdaptiveTextInput).props.onSubmitEditing;
beforeEach(() => {
  mockSerial = 0;
  mockDisk.clear();
  for (const uri of originals) mockDisk.set(uri, 'original ' + uri);
  mockRemoved.length = 0;
  mockRead.mockReset().mockResolvedValue(undefined);
  mockCopy.mockReset().mockResolvedValue(undefined);
  mockUpload.mockReset().mockImplementation(async (files) => files.map((file) => file.name));
  send.mockReset().mockResolvedValue(true);
  jest.clearAllMocks();
  mount();
});
afterEach(() => {
  unmount();
  for (const uri of originals) expect(mockDisk.get(uri)).toBe('original ' + uri);
  expect(mockRemoved.every((uri) => uri.startsWith(directory))).toBe(true);
  disposeChatRuntime(session);
  jest.restoreAllMocks();
});

test('two gallery rounds remove all four draft copies and none of the originals', async () => {
  for (let round = 0; round < 2; round++) {
    await attach(photo, other);
    expect(remove()).toHaveLength(2);
    act(() => remove()[0].props.onPress());
    act(() => remove()[0].props.onPress());
    expect(tray()).toEqual([]);
  }
  expect(mockCopy).toHaveBeenCalledTimes(4);
  expect(copies()).toHaveLength(0);
  unmount();
  expect(mockRemoved).toHaveLength(4);
});

test('a batch can still be copying when the composer is abandoned', async () => {
  const delayed = gate();
  mockCopy.mockImplementationOnce(() => delayed.wait);
  await attach(photo, other);
  expect(tray()).toEqual([]);
  expect(copies()).toHaveLength(2);
  unmount();
  const during = copies().length;
  await act(async () => {
    delayed.release();
  });
  expect({ during, after: copies().length }).toEqual({ during: 1, after: 0 });
});

test('a partially written failed copy is cleaned separately from its successful sibling', async () => {
  mockCopy.mockRejectedValueOnce(new Error('interrupted copy'));
  await attach(photo, other);
  expect(tray()).toHaveLength(1);
  expect(copies()).toEqual([tray()[0].uri]);
  expect(showToast.error).toHaveBeenCalledTimes(1);
  unmount();
  expect(copies()).toHaveLength(0);
});

test('overlapping picks use the remaining capacity at completion and free the overflow', async () => {
  const delayed = gate();
  mockCopy.mockImplementationOnce(() => delayed.wait);
  await attach(photo, photo);
  await attach(...Array(MAX_ATTACHMENTS - 1).fill(other));
  await act(async () => {
    delayed.release();
  });
  expect(tray()).toHaveLength(MAX_ATTACHMENTS);
  expect(new Set(copies())).toEqual(new Set(tray().map((file) => file.uri)));
  expect(mockRemoved).toHaveLength(1);
  unmount();
  expect(copies()).toHaveLength(0);
});

const read = async (uri: string) => new TextDecoder().decode(await attachmentBytes(uri));

test('a same-name selection and its duplicate own separate copies, leaving old messages and sources readable', async () => {
  await attach(photo, photo);
  const [first, second] = tray();
  expect(first.name).toBe('original.jpg');
  expect(first.name).toBe(second.name);
  expect(first.uri).not.toBe(second.uri);
  const dismiss = remove()[0].props.onPress;
  act(() => {
    dismiss();
    dismiss();
  });
  expect(copies()).toEqual([second.uri]);
  expect(await read(second.uri)).toBe(mockDisk.get(photo));
  unmount();
  expect(copies()).toEqual([]);
  expect(await read('file:///previous/chat-attachments/original.jpg')).toBe('original ' + old);
  expect(await read(photo)).toBe('original ' + photo);
  expect(await read(unknown)).toBe('original ' + unknown);
});

test('an occupied destination grants no permission to overwrite or remove it', async () => {
  const collision = directory + 'copy-1.jpg';
  mockDisk.set(collision, 'previous message');
  await attach(photo, other);
  expect(tray()).toHaveLength(1);
  unmount();
  expect(mockRemoved).not.toContain(collision);
  expect(await read(collision)).toBe('previous message');
});

test('files selected from the document picker are copies, even when the source is in the attachment directory', async () => {
  mockDocuments.mockResolvedValueOnce({
    canceled: false,
    assets: [
      { uri: document, name: 'input.json', mimeType: 'application/json' },
      { uri: unknown, name: 'unrelated.bin', mimeType: 'application/octet-stream' },
    ],
  });
  await pickFrom('Files');
  expect(copies()).toHaveLength(2);
  act(() => remove()[0].props.onPress());
  unmount();
  expect(copies()).toHaveLength(0);
  expect(await read(document)).toBe('original ' + document);
  expect(await read(unknown)).toBe('original ' + unknown);
});

test('web URIs have no cleanup handle, including identical URLs and strings that look local', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  await attach('https://example.invalid/same.jpg', 'https://example.invalid/same.jpg', old);
  expect(tray()).toHaveLength(3);
  act(() => remove()[0].props.onPress());
  unmount();
  expect(mockRemoved).toEqual([]);
  expect(mockCopy).not.toHaveBeenCalled();
});

test('a cancelled selection and a rerender leave the draft alone; clearing invalidates even an old picker callback', async () => {
  await attach(photo);
  const original = tray()[0];
  const oldPick = picker().onPick;
  act(() => picker().onClose());
  mount();
  expect(tray()).toEqual([original]);
  const delayed = gate();
  mockCopy.mockImplementationOnce(() => delayed.wait);
  await attach(other);
  act(() => ref.current!.discardAttachments());
  expect(tray()).toEqual([]);
  expect(mockDisk.has(original.uri)).toBe(false);
  await attach(photo);
  const fresh = tray()[0];
  await act(async () => {
    oldPick([{ path: other }]);
    delayed.release();
  });
  expect(mockCopy).toHaveBeenCalledTimes(3);
  expect(tray()).toEqual([fresh]);
  expect(copies()).toEqual([fresh.uri]);
});

test('sending only a note during a turn keeps the original files for the next turn', async () => {
  await attach(photo);
  const [waiting] = tray();
  mount(send, true);
  act(() => tree!.root.findByType(AdaptiveTextInput).props.onChangeText('one more step'));
  await act(submit());
  expect(send).toHaveBeenCalledWith('one more step', []);
  expect(tray()).toEqual([waiting]);
  expect(await read(waiting.uri)).toBe(mockDisk.get(photo));
  mount(send, false);
  await act(submit());
  expect(send).toHaveBeenLastCalledWith('', [waiting]);
  expect(tray()).toEqual([]);
  unmount();
  expect(copies()).toEqual([waiting.uri]);
});

test('a picker returning during send is not consumed by the earlier message', async () => {
  await attach(photo);
  const [sent] = tray();
  const sending = gate(),
    picking = gate();
  mockCopy.mockImplementationOnce(() => picking.wait);
  await attach(other);
  send.mockImplementationOnce(async () => {
    await sending.wait;
    return true;
  });
  let done!: Promise<void>;
  await act(async () => {
    done = submit()();
    picking.release();
  });
  const [, later] = tray();
  expect(later).toBeDefined();
  await act(async () => {
    sending.release();
    await done;
  });
  expect(tray()).toEqual([later]);
  unmount();
  expect(copies()).toEqual([sent.uri]);
});

const session = { scope: AGENT_SCOPE, id: 'sample' };
function connect() {
  useChatSessionStore.setState({ sessions: {} });
  useAIAssistantStore.setState({
    provider: { id: 'p', type: 'openai', name: 'Test', apiKey: 'test', modelName: 'sample', temperature: 0 },
  });
  const model = new MockLanguageModelV4({
    doStream: async () => {
      throw new Error('model failed after accepting files');
    },
  });
  const host = {
    createAgent: () => new ToolLoopAgent({ model, maxRetries: 0 }),
    attachments: shellAttachments,
  };
  const runtime = chatRuntime(session, host);
  const release = runtime.retain();
  send.mockImplementation((message, files) => runtime.send(message, files));
  return { runtime, host, release };
}

// The store publishes a settled transcript even when the model fails after accepting the user's message.
function afterModelError(key: string) {
  return new Promise<void>((resolve) => {
    const unsubscribe = useChatSessionStore.subscribe((store) => {
      if (store.sessions[key]?.interruption?.kind === 'error') {
        unsubscribe();
        resolve();
      }
    });
  });
}

test('an accepted upload survives removal, unmount, model failure and reopening the actual transcript', async () => {
  const { runtime, host, release } = connect();
  const failed = afterModelError(runtime.key);
  const uploading = gate();
  mockUpload.mockImplementationOnce(async (files) => {
    await uploading.wait;
    return files.map((f) => f.name);
  });
  await attach(photo);
  const [selected] = tray();
  const staleRemove = remove()[0].props.onPress;
  let done!: Promise<void>;
  await act(async () => {
    done = submit()();
    staleRemove();
  });
  expect(mockUpload).toHaveBeenCalledTimes(1);
  expect(tray()).toEqual([selected]);
  act(() => remove()[0].props.onPress());
  unmount();
  release();
  expect(copies()).toEqual([selected.uri]);
  uploading.release();
  await done;
  await expect(send.mock.results[0].value).resolves.toBe(true);
  await failed;
  disposeChatRuntime(session);
  const reopened = chatRuntime(session, host);
  const file = reopened.chat.messages.flatMap((message) => message.parts).find((part) => part.type === 'file');
  expect(file?.url).toBe(selected.uri);
  expect(await read(file!.url)).toBe(mockDisk.get(photo));
  expect(copies()).toEqual([selected.uri]);
  expect(mockRemoved).toEqual([]);
});

test.each(['retry', 'unmount', 'clear'])('one read fails with another still open: %s', async (mode) => {
  const { runtime, release } = connect();
  await attach(photo, other);
  const files = tray();
  const delayed = gate();
  mockRead.mockRejectedValueOnce(new Error('read interrupted')).mockImplementationOnce(() => delayed.wait);
  let done!: Promise<void>;
  let finished = false;
  await act(async () => {
    done = submit()().finally(() => {
      finished = true;
    });
  });
  expect(mockRead).toHaveBeenCalledTimes(2);
  if (mode === 'unmount') unmount();
  if (mode === 'clear') act(() => ref.current!.discardAttachments());
  expect(finished).toBe(false);
  expect(copies()).toHaveLength(2);
  expect(mockUpload).not.toHaveBeenCalled();
  await act(async () => {
    delayed.release();
    await done;
  });
  await expect(send.mock.results[0].value).resolves.toBe(false);
  expect(mockUpload).not.toHaveBeenCalled();
  expect(runtime.chat.messages).toHaveLength(0);
  if (mode === 'retry') {
    expect(tray()).toEqual(files);
    expect(copies()).toHaveLength(2);
    const failed = afterModelError(runtime.key);
    await act(async () => {
      await submit()();
      await failed;
    });
    await expect(send.mock.results[1].value).resolves.toBe(true);
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockUpload.mock.calls[0][0].map((file) => file.name)).toEqual(['original.jpg', 'other.jpg']);
    expect(tray()).toEqual([]);
  }
  unmount();
  release();
  expect(copies()).toHaveLength(mode === 'retry' ? 2 : 0);
});

test('temporarily hiding a mounted composer keeps the same readable draft until actual unmount', async () => {
  const hidden = gate();
  function Screen({ suspended }: { suspended: boolean }) {
    if (suspended) throw hidden.wait;
    return <ChatInput attachments onShowIdeas={jest.fn()} onSend={send} />;
  }
  const view = (suspended: boolean) => (
    <Suspense fallback={null}>
      <Screen suspended={suspended} />
    </Suspense>
  );
  act(() => tree!.update(view(false)));
  await attach(photo);
  const selected = tray()[0];
  act(() => tree!.update(view(true)));
  const kept = copies().length;
  await act(async () => {
    tree!.update(view(false));
    hidden.release();
  });
  expect(kept).toBe(1);
  expect(tray()).toEqual([selected]);
  expect(await read(selected.uri)).toBe('original ' + photo);
  unmount();
  expect(copies()).toHaveLength(0);
});

test('Photos and Camera use the same copy boundary, even if an old remove event repeats after a repick', async () => {
  const pick = async (index: number) => pickFrom(index === 0 ? 'Photos' : 'Camera');
  await pick(0);
  const dismiss = remove()[0].props.onPress;
  act(() => dismiss());
  expect(copies()).toHaveLength(0);
  mockSerial = 0; // Force reuse of the old id after the old copy is gone.
  await pick(1);
  const [camera] = tray();
  act(() => dismiss());
  expect(tray()).toEqual([camera]);
  expect(await read(camera.uri)).toBe('original ' + other);
  unmount();
  expect(copies()).toHaveLength(0);
});
