import { useServersStore } from '@/features/server/stores/server-store';
import { shell } from './run';
import { resetKeys, seedKeys } from '../../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);

jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => `id-${++next}` };
});

beforeEach(async () => {
  jest.clearAllMocks();
  useServersStore.setState({ servers: [], refreshServer: jest.fn(async () => {}) });
  resetKeys();
  await seedKeys(
    { vast: 'vast-key', runpod: 'rp-key', civitai: 'civ', 'var.NANOGPT_API_KEY': 'x' },
    { 'var.NANOGPT_API_KEY': { name: 'NANOGPT_API_KEY', sendToLaunch: true } },
  );
});

test('credentials include account status only, never values or old container variables', async () => {
  const result = await shell()('portal credentials');
  expect(result.json).toEqual({ vast: true, runpod: true, civitai: true, huggingFace: false, rejected: [] });
  expect(result.stdout).not.toContain('vast-key');
});

test('rental and supervisor commands are absent from both help and dispatch', async () => {
  const run = shell();
  const help = (await run('portal help')).stdout;
  for (const retired of [
    'balance',
    'hardware',
    'instances',
    'server launch',
    'server destroy',
    'server exec',
    'server restart-comfy',
    'server retry-models',
    'server logs',
  ]) {
    expect(help).not.toContain(`portal ${retired}`);
    expect((await run(`portal ${retired}`)).exitCode).toBe(2);
  }
  expect((await run('portal server status home --wait ready')).exitCode).toBe(2);
});

test('list, check and remove a previously rented connection just like a manual server', async () => {
  const run = shell();
  const saved = {
    id: 'saved-id',
    name: 'Studio: old',
    token: 'never-disclose',
    useSSL: 'Auto' as const,
    host: 'comfy.example.com',
    port: 8188,
    status: 'online' as const,
    cloud: { provider: 'vast' as const, instanceId: 42, pricePerHour: 1, startedAt: 1 },
  };
  useServersStore.setState({ servers: [saved] });
  const list = await run('portal server list');
  expect(list.json).toEqual([
    { id: saved.id, name: saved.name, host: saved.host, port: saved.port, status: 'online', ssl: 'auto' },
  ]);
  expect((await run('portal server get saved-id')).json).toEqual(list.json[0]);
  expect((await run('portal server status "Studio: old"')).json).toEqual(list.json[0]);
  expect(useServersStore.getState().refreshServer).toHaveBeenCalledWith(saved.id);
  expect(useServersStore.getState().servers).toEqual([saved]);
  expect((await run('portal server rm studio')).json).toMatchObject({ removed: saved.id, warning: expect.any(String) });
  expect((await run('portal server list')).json).toEqual([]);
});

test('manual connections keep existing add, validation, status and remove operations', async () => {
  const run = shell();
  const added = await run('portal server add --name Home --host 192.168.1.20 --port 8188');
  expect(added.json).toMatchObject({ name: 'Home', host: '192.168.1.20', port: 8188, ssl: 'auto' });
  expect((await run('portal server add --name Bad --host "not a host!"')).exitCode).toBe(4);
  expect((await run('portal server status home')).json).toEqual(added.json);
  expect((await run('portal server rm home')).json).toEqual({ removed: added.json.id, name: 'Home' });
});
