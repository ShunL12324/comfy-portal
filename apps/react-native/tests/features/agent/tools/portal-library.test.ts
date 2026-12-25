import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { useLibraryRead } from '@/features/workflow/stores/library-storage';
import { useEnvironmentRead, useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { reviews } from '@/features/agent/tools/command-review';
import { readLibrary, reviewFor } from '@/features/agent/tools/portal-library';
import { createBashTool } from '@/features/agent/tools/bash-tool';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/features/agent/sandbox/secrets', () => ({ seal: (s: string) => s }));
const server = {
  id: 's',
  host: 'studio.local',
  port: 8188,
  useSSL: 'Auto',
  name: 'Studio',
  token: 'private-test',
  tokenSlot: 'v1',
} as const;
const item = { id: 'env', name: 'Cabin', models: [{ url: 'private-url' }] };
const thread = 'server-at:v1:s';
beforeEach(() => {
  useLibraryRead.setState({ connections: 'ready', workflows: 'ready' });
  useEnvironmentRead.setState('ready');
  useServersStore.setState({ servers: [server as never, { ...server, id: 'other' } as never] });
  useWorkflowStore.setState({
    workflow: [
      { id: '1', serverId: 's', name: 'Cabin', data: { prompt: 'not-public' } } as never,
      { id: '2', serverId: 'other', name: 'Cabin' } as never,
    ],
  });
  useEnvironmentStore.setState({ environments: [item as never] });
  useKeyIndexStore.setState({ ready: true, entries: { civitai: { state: 'rejected', lastFour: 'part' } as never } });
});
test('directories include local handles and access states but omit secrets, URLs and graph contents', () => {
  expect(readLibrary('workflows', thread)).toEqual({
    section: 'workflows',
    items: [{ id: '1', serverId: 's', name: 'Cabin', detail: 'Studio', destination: 'v1' }],
  });
  expect(readLibrary('queue', thread, 'missing')).toHaveProperty('error');
  const cards = (['accounts', 'connections', 'workflows', 'environments'] as const).map((s) => readLibrary(s, thread));
  expect(JSON.stringify(cards)).not.toMatch(/private|part|not-public/);
  expect(JSON.stringify(cards)).toContain('rejected');
  useLibraryRead.setState({ connections: 'failed' });
  expect(readLibrary('queue', thread)).toHaveProperty('error');
});
test('a permission is invalidated on replacement even when the display name is unchanged', async () => {
  const review = reviewFor(thread, () => true);
  const decide = () => reviews.read(thread, 'a')!.decide(true);
  const change = review('portal env rm env', 'a');
  const first = reviews.read(thread, 'a')!;
  useEnvironmentStore.setState({ environments: [{ ...item } as never] });
  expect(reviews.read(thread, 'a')).toBeUndefined();
  first.decide(true);
  expect(await change).toBe('stale');
  const again = review('portal comfy s models', 'a');
  useServersStore.setState({ servers: [{ ...server, tokenSlot: 'v2' } as never, { ...server, id: 'other' } as never] });
  expect(reviews.read(thread, 'a')).toBeUndefined();
  expect(await again).toBe('stale');
  const wait = review('portal comfy s models', 'a');
  const { servers } = useServersStore.getState();
  useServersStore.setState({ servers: servers.map((s) => ({ ...s, latency: 23 })) });
  decide();
  expect(await wait).toBe('allow');
});
test('the command waits, can be stopped or denied and only executes once after an explicit decision', async () => {
  const exec = jest.fn(async () => ({ stdout: 'ok', stderr: '', exitCode: 0, cwd: 'home' }));
  const tool = createBashTool(
    async () => ({ exec }) as never,
    thread,
    () => true,
    reviewFor(thread, () => true),
  );
  const run = async (signal?: AbortSignal) =>
    tool.execute!(
      { short_description: 'Check', command: 'portal comfy s models' },
      { toolCallId: 'm', messages: [], abortSignal: signal, context: {} },
    );
  const controller = new AbortController();
  const one = run(controller.signal);
  await Promise.resolve();
  const earlier = reviews.read(thread, 'm')!;
  expect(earlier.card).toEqual({ title: 'Read available models', detail: 'Studio' });
  expect(exec).not.toHaveBeenCalled();
  controller.abort();
  await expect(one).rejects.toThrow();
  expect(reviews.read(thread, 'm')).toBeUndefined();
  const two = run();
  await Promise.resolve();
  earlier.decide(true);
  reviews.read(thread, 'm')!.decide(false);
  expect(await two).toMatch(/Declined/);
  expect(exec).not.toHaveBeenCalled();
  const three = run();
  await Promise.resolve();
  const live = reviews.read(thread, 'm')!;
  live.decide(true);
  live.decide(true);
  expect(await three).toMatch(/exit 0/);
  expect(exec).toHaveBeenCalledTimes(1);
});
