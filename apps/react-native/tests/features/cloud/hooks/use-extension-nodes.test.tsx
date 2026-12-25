import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useExtensionNodes } from '@/features/cloud/hooks/use-extension-nodes';
import type { Server } from '@/features/server/types';
import { readObjectInfo, type ObjectInfoRead } from '@/services/extension-nodes';

let mockServers: Server[] = [];
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: (selector: (store: { servers: Server[] }) => unknown) => selector({ servers: mockServers }),
}));
jest.mock('@/services/extension-nodes', () => ({
  ...jest.requireActual('@/services/extension-nodes'),
  readObjectInfo: jest.fn(),
}));
jest.mock('@/services/network', () => ({}));

const first: Server = {
  id: 'a',
  name: 'Studio',
  host: 'studio.local',
  port: 8188,
  status: 'online',
  useSSL: 'Auto',
  cloud: { provider: 'vast', instanceId: 33, startedAt: 0, pricePerHour: 1, environmentId: 'old' },
};
const second: Server = { id: 'b', name: 'Home', host: 'home.local', port: 8188, status: 'offline', useSSL: 'Always' };
const answer = (title: string) => ({ readAt: 42, info: { [title]: { python_module: 'custom_nodes.KJ' } } });
const read = jest.mocked(readObjectInfo);
let root: ReactTestRenderer;

function Probe({ folder = 'KJ' }: { folder?: string | null }) {
  return <Reading value={useExtensionNodes(folder)} />;
}
function Reading(_props: { value: ReturnType<typeof useExtensionNodes> }) {
  return null;
}
function state(): ReturnType<typeof useExtensionNodes> {
  return root.root.findByType(Reading).props.value;
}

beforeEach(async () => {
  mockServers = [first, second];
  read.mockReset();
  await act(async () => {
    root = create(<Probe />);
  });
});
afterEach(() => act(() => root.unmount()));

test('does not infer a server from a legacy rental, and a late reading cannot replace the new selection', async () => {
  expect(state().read).toEqual({ state: 'none' });
  expect(read).not.toHaveBeenCalled();
  let resolve!: (value: ObjectInfoRead) => void;
  read
    .mockReturnValueOnce(
      new Promise((finish) => {
        resolve = finish;
      }),
    )
    .mockResolvedValueOnce(answer('B'));
  await act(async () => state().choose(first.id));
  const signal = read.mock.calls[0][1];
  expect(state().read.state).toBe('loading');
  await act(async () => state().choose(second.id));
  expect(signal.aborted).toBe(true);
  await act(async () => resolve(answer('A')));
  expect(state().selected).toBe(second);
  expect(state().read).toEqual({ state: 'ready', readAt: 42, nodes: [{ title: 'B', classType: 'B' }] });
});

test.each([
  ['host', { host: 'new.local' }],
  ['port', { port: 8189 }],
  ['token', { token: 'new' }],
  ['protocol', { useSSL: 'Never' as const }],
  ['deleted', null],
] as const)('invalidates a result on %s change and waits for another choice', async (_name, change) => {
  read.mockResolvedValue(answer('A'));
  await act(async () => state().choose(first.id));
  expect(state().read.state).toBe('ready');
  mockServers = change ? [{ ...first, ...change }] : [];
  await act(async () => root.update(<Probe />));
  expect(state().read.state).toBe('none');
  expect(state().selected).toBeUndefined();
  mockServers = [first];
  await act(async () => root.update(<Probe />));
  expect(state().read.state).toBe('none');
  expect(read).toHaveBeenCalledTimes(1);
});

test('a failure can be retried and empty results include their source and time', async () => {
  read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ info: {}, readAt: 123 });
  await act(async () => state().choose(first.id));
  expect(state().read.state).toBe('failed');
  await act(async () => state().choose(first.id));
  expect(state().read).toEqual({ state: 'ready', nodes: [], readAt: 123 });
  mockServers = [{ ...first, name: 'Updated name', latency: 12 }];
  await act(async () => root.update(<Probe />));
  expect(state().selected?.name).toBe('Updated name');
  expect(read).toHaveBeenCalledTimes(2);
  await act(async () => root.update(<Probe folder={null} />));
  await act(async () => root.update(<Probe />));
  expect(state().read.state).toBe('none');
  expect(read).toHaveBeenCalledTimes(2);
});
