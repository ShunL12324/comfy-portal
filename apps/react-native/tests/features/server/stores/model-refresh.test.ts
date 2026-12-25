import type { Model, Server } from '@/features/server/types';
import { useServersStore } from '@/features/server/stores/server-store';

const mockFetch = jest.fn();
jest.mock('@/services/network', () => ({
  buildServerUrl: async (_scheme: string, host: string, port: number, path: string) =>
    'https://' + host + ':' + port + path,
  fetchWithAuth: (...args: unknown[]) => mockFetch(...args),
}));

const model = (type: string, name: string): Model => ({ type, name, hasPreview: false });
const saved: Server = {
  id: 'models',
  host: 'a.invalid',
  useSSL: 'Always',
  port: 443,
  name: 'A',
  status: 'online',
  lastModelSync: 100,
  models: [model('checkpoints', 'base'), model('loras', 'fine'), model('vae', 'untouched')],
};
const state = useServersStore.getState;
const first = () => state().servers[0];
const scan = (...folders: string[]) => state().syncModels(saved.id, { folders, refreshPreviews: true });
const names = () =>
  first()
    .models?.map((m) => m.name)
    .sort();

const response = (data?: unknown) => ({ ok: data !== undefined, json: async () => data });
function folder() {
  let finish!: (name?: string | null) => void;
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const result = new Promise((resolve) => {
    finish = (name) =>
      resolve(response(name === undefined ? undefined : name === null ? [] : [{ name, pathIndex: 0 }]));
  });
  return {
    finish,
    ready,
    read: jest.fn(() => {
      started();
      return result;
    }),
  };
}
let checkpoints: ReturnType<typeof folder>;
let loras: ReturnType<typeof folder>;
beforeEach(async () => {
  await useServersStore.persist.rehydrate();
  useServersStore.setState({ servers: [saved] });
  checkpoints = folder();
  loras = folder();
  mockFetch.mockReset().mockImplementation(async (source: string) => {
    const path = new URL(source).pathname;
    if (path === '/system_stats') return response({ system: { os: 'linux' } });
    if (path === '/experiment/models') return response([{ name: 'checkpoints' }, { name: 'loras' }]);
    if (path === '/experiment/models/checkpoints') return checkpoints.read();
    if (path === '/experiment/models/loras') return loras.read();
    return response(); // A missing optional thumbnail does not invalidate a successful listing.
  });
});

test.each(['replacement', 'empty', 'unavailable'] as const)(
  'a late %s folder cannot clobber another concurrent refresh; coalesced calls share the verdict',
  async (mode) => {
    const a = scan('checkpoints');
    const copy = scan('checkpoints');
    const b = scan('loras');
    await Promise.all([checkpoints.ready, loras.ready]);
    loras.finish('new-lora');
    const second = await b;
    expect(names()).toEqual(['base', 'new-lora', 'untouched']);
    checkpoints.finish(mode === 'replacement' ? 'new-base' : mode === 'empty' ? null : undefined);
    const results = await Promise.all([a, copy]);
    expect(names()).toEqual(
      mode === 'empty'
        ? ['new-lora', 'untouched']
        : [mode === 'replacement' ? 'new-base' : 'base', 'new-lora', 'untouched'],
    );
    expect(checkpoints.read).toHaveBeenCalledTimes(1);
    expect(second).toBe(true);
    expect(results).toEqual([mode !== 'unavailable', mode !== 'unavailable']);
  },
);

test('a partial scan commits only readable folders and reports failure to both callers', async () => {
  const one = scan('checkpoints', 'loras');
  const two = scan('loras', 'checkpoints');
  await Promise.all([checkpoints.ready, loras.ready]);
  loras.finish();
  checkpoints.finish('new-base');
  const results = await Promise.all([one, two]);
  expect(names()).toEqual(['fine', 'new-base', 'untouched']);
  expect(first().lastModelSync).toBe(100);
  expect(checkpoints.read).toHaveBeenCalledTimes(1);
  expect(loras.read).toHaveBeenCalledTimes(1);
  expect(results).toEqual([false, false]);
});

test('a detached scan, unavailable catalogue and deleted server do not report success', async () => {
  const pending = scan('checkpoints');
  await checkpoints.ready;
  const changed = { ...saved, host: 'b.invalid', tokenSlot: 'new', models: [model('checkpoints', 'keep')] };
  useServersStore.setState({ servers: [changed] });
  checkpoints.finish('old');
  await expect(pending).resolves.toBe(false);
  mockFetch.mockResolvedValue(response());
  await expect(scan('checkpoints')).resolves.toBe(false);
  expect(names()).toEqual(['keep']);
  expect(first().lastModelSync).toBe(100);
  useServersStore.setState({ servers: [] });
  await expect(scan('checkpoints')).resolves.toBe(false);
});
