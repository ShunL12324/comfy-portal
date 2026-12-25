import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ServerImagePicker } from '@/features/comfy-node/components/node/common/server-image-picker';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { clearNodeSchemaCache } from '@/services/node-schema';

jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: jest.requireActual('zustand').create(() => ({ servers: [] })),
}));
let mockSequence = 0;
jest.mock('@/utils/uuid', () => ({ generateUUID: () => String(++mockSequence) }));
const mockFetch = jest.fn();
const mockUrl = jest.fn();
const mockStill = jest.fn();
jest.mock('@/services/network', () => ({
  buildServerUrl: (...args: unknown[]) => mockUrl(...args),
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));
jest.mock('@/components/common/selectors/bottom-sheet', () => ({
  SearchableBottomSheet: (props: any) => {
    const { createElement, Fragment } = jest.requireActual('react');
    return createElement(
      'Sheet',
      props,
      props.options.map((item: any) => createElement(Fragment, { key: item.value }, props.renderItem?.(item, false))),
    );
  },
}));
jest.mock('@/components/common/selectors/bottom-sheet/item', () => ({ getOptionSurfaceStyle: () => ({}) }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Copy',
  StateIcon: 'StateIcon',
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ SheetLoading: 'SheetLoading' }));
jest.mock('@/components/ui/view', () => ({ View: 'Box' }));
jest.mock('@/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Press' }));
jest.mock('@/components/ui/vstack', () => ({ VStack: 'Stack' }));
jest.mock('@/features/gallery/hooks/use-video-still', () => ({
  useVideoStill: (...args: unknown[]) => mockStill(...args),
}));
jest.mock('@/constants/icons', () => ({}));
jest.mock('expo-image', () => ({ Image: 'Image' }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => false }));

const a: Server = {
  id: 's',
  host: 'a.invalid',
  port: 8188,
  name: 'A',
  token: 'example-a',
  status: 'online',
  useSSL: 'Always',
};
const b = { ...a, host: 'b.invalid', token: 'example-b', tokenSlot: 'b' };
const set = (server?: Server) => {
  useServersStore.setState({ servers: server ? [server] : [] });
};
const url = (_ssl: string, host: string, port: number, path: string) => 'https://' + host + ':' + port + path;
const reply = (files: string[]) => ({
  ok: true,
  json: async () => ({
    Loader: { input: { required: { file: [files] } } },
  }),
});
const select = jest.fn();
const close = jest.fn();
let tree: ReactTestRenderer;
const sheet = () => tree.root.findByProps({ title: 'Server images' });
const shown = () =>
  tree.root.findAllByProps({ contentFit: 'cover' }).map((image) => {
    const uri = new URL(image.props.source.uri);
    return [uri.hostname, uri.searchParams.get('token'), uri.searchParams.get('filename')];
  });
async function open(media: 'image' | 'video' = 'image') {
  await act(async () => {
    tree = create(
      <ServerImagePicker
        isVisible
        serverId="s"
        classType="Loader"
        inputName="file"
        value=""
        onSelect={select}
        onClose={close}
        media={media}
      />,
    );
  });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockReset();
  mockUrl.mockReset().mockImplementation(async (...args: Parameters<typeof url>) => url(...args));
  clearNodeSchemaCache();
  set(a);
});
afterEach(() => act(() => tree.unmount()));

test('an open sheet keeps its rows on rename, clears them on move, and ignores the old refresh and old choice', async () => {
  let endA!: (value: ReturnType<typeof reply>) => void;
  let endB!: () => void;
  mockFetch
    .mockResolvedValueOnce(reply(['old.png']))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          endA = resolve;
        }),
    )
    .mockResolvedValueOnce(reply(['new.png']));
  await open();
  expect(shown()).toEqual([['a.invalid', 'example-a', 'old.png']]);
  const first = sheet();
  const stalePress = tree.root.findByProps({ accessibilityLabel: 'old.png' }).props.onPress;
  await act(async () => set({ ...a, name: 'Renamed' }));
  expect(sheet()).toBe(first);
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(shown()).toEqual([['a.invalid', 'example-a', 'old.png']]);
  await act(async () => {
    void sheet().props.onRefresh();
  });
  mockUrl.mockImplementation(async (...args: Parameters<typeof url>) => {
    if (args[1] === 'b.invalid' && args[3] === '/view')
      await new Promise<void>((resolve) => {
        endB = resolve;
      });
    return url(...args);
  });
  await act(async () => set(b));
  expect(sheet()).toBe(first);
  expect(shown()).toEqual([]);
  act(() => stalePress());
  expect(select).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await act(async () => endB());
  expect(shown()).toEqual([['b.invalid', 'example-b', 'new.png']]);
  await act(async () => endA(reply(['late.png'])));
  expect(sheet().props.options.map((item: any) => item.value)).toEqual(['new.png']);
  expect(shown()).toEqual([['b.invalid', 'example-b', 'new.png']]);
  act(() => tree.root.findByProps({ accessibilityLabel: 'new.png' }).props.onPress());
  expect(select.mock.calls).toEqual([['new.png']]);
  expect(close).toHaveBeenCalledTimes(1);
  await act(async () => set());
  expect(shown()).toEqual([]);
});

test('visible video rows query the right host and never use B credentials for A', async () => {
  const heads: string[][] = [];
  let endA!: () => void;
  mockFetch.mockImplementation(async (uri: string, token: string, options?: { method: string }) => {
    if (options?.method !== 'HEAD') return reply(['same.mp4']);
    const host = new URL(uri).hostname;
    heads.push([host, token]);
    if (host === 'a.invalid')
      await new Promise<void>((resolve) => {
        endA = resolve;
      });
    return { ok: true, headers: { get: () => '42' } };
  });
  const markVisible = () =>
    tree.root.findByProps({ title: 'Server videos' }).props.onViewableItemsChanged({
      viewableItems: [{ item: { value: 'same.mp4' } }],
    });
  await open('video');
  await act(async () => markVisible());
  expect(heads).toEqual([['a.invalid', 'example-a']]);
  await act(async () => set(b));
  await act(async () => markVisible());
  await act(async () => endA());
  expect(heads).toEqual([
    ['a.invalid', 'example-a'],
    ['b.invalid', 'example-b'],
  ]);
  const uris = mockStill.mock.calls.map(([uri]) => uri).filter(Boolean);
  expect(uris.length).toBeGreaterThan(0);
  for (const uri of uris) {
    expect(new URL(uri).hostname).toBe('b.invalid');
    expect(new URL(uri).searchParams.get('token')).toBe('example-b');
  }
});

test.each([401, 403, 200])('cached same-address poster after replacing the token, HEAD %i', async (status) => {
  const cache = new Map<string, string>();
  const requests: string[] = [];
  mockStill.mockImplementation((uri?: string, key?: string) => {
    if (!key) return undefined;
    if (uri && !cache.has(key)) {
      requests.push(uri);
      cache.set(key, uri.includes('example-a') ? 'file:///A.jpg' : 'file:///B.jpg');
    }
    return cache.get(key);
  });
  mockFetch.mockImplementation(async (_uri: string, token: string, options?: { method: string }) => {
    if (options?.method !== 'HEAD') return reply(['same.mp4']);
    const code = token === a.token ? 200 : status;
    return { ok: code === 200, status: code, headers: { get: () => null } };
  });
  const visible = () =>
    tree.root.findByProps({ title: 'Server videos' }).props.onViewableItemsChanged({
      viewableItems: [{ item: { value: 'same.mp4' } }],
    });
  const posters = () => tree.root.findAllByProps({ contentFit: 'cover' }).map((image) => image.props.source.uri);
  await open('video');
  await act(async () => visible());
  expect(posters()).toEqual(['file:///A.jpg']);
  await act(async () => set({ ...a, token: b.token }));
  await act(async () => visible());
  expect(posters()).toEqual(status === 200 ? ['file:///B.jpg'] : []);
  expect(requests).toHaveLength(status === 200 ? 2 : 1);
  expect([...cache.keys()].join(' ')).not.toMatch(/example-[ab]/);
});

test('reopening after a rename or status change reuses the cached poster for the same version', async () => {
  mockFetch.mockImplementation(async (_uri: string, _token: string, options?: { method: string }) =>
    options?.method === 'HEAD' ? { ok: true, headers: { get: () => '123' } } : reply(['same.mp4']),
  );
  const cache = new Set<string>();
  let reads = 0;
  mockStill.mockImplementation((uri?: string, key?: string) => {
    if (!key) return undefined;
    if (uri && !cache.has(key)) {
      reads += 1;
      cache.add(key);
    }
    return cache.has(key) ? 'file:///saved.jpg' : undefined;
  });
  for (const server of [a, { ...a, name: 'Other name' }, { ...a, latency: 79 }]) {
    set(server);
    await open('video');
    await act(async () =>
      tree.root.findByProps({ title: 'Server videos' }).props.onViewableItemsChanged({
        viewableItems: [{ item: { value: 'same.mp4' } }],
      }),
    );
    expect(tree.root.findByProps({ contentFit: 'cover' }).props.source.uri).toBe('file:///saved.jpg');
    act(() => tree.unmount());
  }
  expect(reads).toBe(1);
});

test('manual refresh rejects on failure without disclosing the request, then reads the actual new inventory', async () => {
  mockFetch
    .mockResolvedValueOnce(reply(['old.png']))
    .mockRejectedValueOnce(new Error('private-request-contents'))
    .mockResolvedValueOnce(reply(['new.png']));
  await open();
  await act(async () => {
    await expect(sheet().props.onRefresh()).rejects.toThrow('Could not refresh the file list');
  });
  expect(shown()).toEqual([]);
  await act(async () => {
    await sheet().props.onRefresh();
  });
  expect(shown()).toEqual([['a.invalid', 'example-a', 'new.png']]);
});
