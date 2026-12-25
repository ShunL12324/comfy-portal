import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import { clearNodeSchemaCache, getNodeSchema } from '@/services/node-schema';

jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: jest.requireActual('zustand').create(() => ({ servers: [] })),
}));
const mockFetch = jest.fn();
jest.mock('@/services/network', () => ({
  buildServerUrl: async (_ssl: string, host: string, port: number, path: string) =>
    'https://' + host + ':' + port + path,
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));

const saved: Server = {
  id: 'server',
  name: 'Home',
  host: 'a.invalid',
  useSSL: 'Always',
  port: 8188,
  token: 'test-a',
  status: 'online',
};
const moved = { ...saved, host: 'b.invalid', token: 'test-b', tokenSlot: 'b' };
const set = (server?: Server) => {
  useServersStore.setState({ servers: server ? [server] : [] });
};
const read = () => getNodeSchema(saved.id, 'LoadImage');
const reply = (name: string) => ({
  ok: true,
  json: async () => ({
    LoadImage: { input: { required: { image: [[name]] } } },
  }),
});
const defer = () => {
  let end!: (value: ReturnType<typeof reply>) => void;
  mockFetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        end = resolve;
      }),
  );
  return (name: string) => end(reply(name));
};

let tree: ReactTestRenderer | undefined;
function Choices(_props: { options?: string[] }) {
  return null;
}
const options = () => tree!.root.findByType(Choices).props.options;
function Loader() {
  const spec = useNodeSchema(saved.id, 'LoadImage')?.inputs.image;
  return <Choices options={spec?.kind === 'combo' ? spec.options : undefined} />;
}
beforeEach(() => {
  mockFetch.mockReset();
  clearNodeSchemaCache();
  set(saved);
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
});

test('a mounted input keeps its options across a rename and drops them before a new server answers', async () => {
  mockFetch.mockResolvedValueOnce(reply('A.png'));
  const finish = defer();
  await act(async () => {
    tree = create(<Loader />);
  });
  expect(options()).toEqual(['A.png']);
  await act(async () => set({ ...saved, name: 'Studio' }));
  expect(mockFetch).toHaveBeenCalledTimes(1);
  expect(options()).toEqual(['A.png']);
  await act(async () => set(moved));
  expect(options()).toBeUndefined();
  expect(
    mockFetch.mock.calls.map(([url, token]) => [new URL(url).hostname, new URL(url).searchParams.get('token'), token]),
  ).toEqual([
    ['a.invalid', 'test-a', 'test-a'],
    ['b.invalid', 'test-b', 'test-b'],
  ]);
  await act(async () => finish('B.png'));
  expect(options()).toEqual(['B.png']);
  await act(async () => set());
  expect(options()).toBeUndefined();
});

test.each(['refresh', 'move', 'A → B → A', 'replace token'])(
  '%s isolates the new pending request and cache',
  async (change) => {
    const old = defer();
    const next = defer();
    const a = read();
    await Promise.resolve();
    if (change === 'refresh') clearNodeSchemaCache(saved.id);
    if (change === 'move') set(moved);
    if (change === 'replace token') set({ ...saved, token: 'test-c' });
    if (change === 'A → B → A') {
      set(moved);
      set({ ...saved, tokenSlot: 'back' });
    }
    const b = read();
    await Promise.resolve();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    old('A.png');
    await expect(a).resolves.toBeNull();
    const alsoB = read();
    await Promise.resolve();
    expect(mockFetch).toHaveBeenCalledTimes(2);
    next('B.png');
    for (const result of [b, alsoB, read()]) {
      await expect(result).resolves.toMatchObject({ inputs: { image: { options: ['B.png'] } } });
    }
    expect(mockFetch).toHaveBeenCalledTimes(2);
  },
);

test('removal during address resolution sends no request', async () => {
  mockFetch.mockResolvedValue(reply('A.png'));
  const a = read();
  set();
  await expect(a).resolves.toBeNull();
  expect(mockFetch).not.toHaveBeenCalled();
});

test('a failed refresh cannot leave old options selected or prevent another refresh', async () => {
  mockFetch
    .mockResolvedValueOnce(reply('A.png'))
    .mockRejectedValueOnce(new Error('Offline'))
    .mockResolvedValueOnce(reply('new.png'));
  await act(async () => {
    tree = create(<Loader />);
  });
  expect(options()).toEqual(['A.png']);
  await act(async () => clearNodeSchemaCache(saved.id));
  expect(options()).toBeUndefined();
  await act(async () => clearNodeSchemaCache(saved.id));
  expect(options()).toEqual(['new.png']);
});
