import { useServersStore } from '@/features/server/stores/server-store';
import { startNodeSettings } from '@/features/workflow/stores/node-display-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import * as runPrompt from '@/features/workflow/services/run-prompt';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import {
  pendingJobStorage,
  usePendingJobsStore,
  type PendingJob,
} from '@/features/generation/stores/pending-jobs-store';
import { GenerationAbortedError, PromptRejectedError } from '@/services/comfy-client';
import { finalizeJob, getClient, reconcileAll } from '@/features/generation/services/job-recovery';
import { fetch as expoFetch } from 'expo/fetch';
import { shell } from './run';

jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => `00000000-0000-4000-8000-00000000000${++next}` };
});
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('@/features/generation/services/job-recovery', () => ({
  getClient: jest.fn(),
  finalizeJob: jest.fn(),
  reconcileAll: jest.fn(async () => {}),
}));

const server = {
  id: 'srv',
  name: 'Studio GPU',
  host: '10.0.0.5',
  port: 8188,
  useSSL: 'Never' as const,
  status: 'online' as const,
};
const graph = {
  '3': { id: '3', class_type: 'KSampler', inputs: { seed: 1, steps: 20, model: ['4', 0] } },
  '4': { id: '4', class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'a.safetensors' } },
};
let history: Record<string, unknown> = {};

beforeAll(startNodeSettings);

beforeEach(() => {
  jest.clearAllMocks();
  useServersStore.setState({ servers: [server as never], refreshServer: jest.fn(async () => {}) });
  usePendingJobsStore.setState({ jobs: [] });
  useMediaStore.setState({ assets: [] });
  useWorkflowStore.setState({ assets: [], bindings: [], workflow: [] });
  useWorkflowStore
    .getState()
    .addWorkflow({ name: 'Portrait', serverId: 'srv', data: graph as never, addMethod: 'preset' });
  history = {};
  (expoFetch as jest.Mock).mockImplementation(async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (path === '/object_info')
      return new Response(
        JSON.stringify({
          KSampler: { category: 'sampling', input: { required: {} } },
          SaveImage: { category: 'image' },
        }),
      );
    if (path === '/models/loras') return new Response(JSON.stringify(['a.safetensors']));
    if (path === '/queue') return new Response(JSON.stringify({ queue_running: [[0, 'p1']], queue_pending: [] }));
    if (path === '/interrupt' && init.method === 'POST') return new Response('');
    if (path.startsWith('/history/')) return new Response(JSON.stringify(history));
    return new Response('nope', { status: 404 });
  });
});

test('comfy requests go through the server settings; nodes, models, queue shortcuts', async () => {
  const run = shell();
  expect((await run('portal comfy studio nodes --filter sampl')).json).toEqual(['KSampler']);
  expect((await run('portal comfy studio models loras')).json).toEqual(['a.safetensors']);
  expect((await run('portal comfy studio queue')).json).toEqual({ running: ['p1'], pending: [] });
  expect((await run('portal comfy studio POST /interrupt')).exitCode).toBe(0);
  expect((expoFetch as jest.Mock).mock.calls.at(-1)[0]).toBe('http://10.0.0.5:8188/interrupt');
  const missing = await run('portal comfy studio GET /nope');
  expect(missing.exitCode).toBe(1);
  expect(missing.stderr).toContain('HTTP 404');
});

test('workflow set changes inputs, refusing unknown or wired ones', async () => {
  const run = shell();
  const set = await run('portal workflow set portrait 3.seed=42 3.steps=8');
  expect(set.json.changes).toEqual([
    { nodeId: '3', input: 'seed', from: 1, to: 42 },
    { nodeId: '3', input: 'steps', from: 20, to: 8 },
  ]);
  expect((await run('portal workflow get portrait')).json['3'].inputs.seed).toBe(42);
  expect((await run('portal workflow set portrait 3.model=x')).exitCode).toBe(4);
  expect((await run('portal workflow set portrait 3.nope=1')).exitCode).toBe(4);
  expect((await run('portal workflow set portrait 9.seed=1')).exitCode).toBe(3);
});

test('workflow run records the job first, queues, waits and saves to the gallery', async () => {
  const promptId = 'server-prompt-1';
  const queuePrompt = jest.fn(async () => {
    // The server finishes it right away and assigns its own id.
    history = {
      [promptId]: {
        status: { status_str: 'success', completed: true },
        outputs: { '9': { images: [{ filename: 'ComfyUI_0001.png', subfolder: '', type: 'output' }] } },
      },
    };
    return promptId;
  });
  (getClient as jest.Mock).mockReturnValue({ queuePrompt, getHistory: async () => history });
  (finalizeJob as jest.Mock).mockImplementationOnce(async (job: PendingJob) => {
    const path = 'file:///gallery/a.png';
    useMediaStore.getState().upsert({
      id: 'image',
      serverId: job.serverId,
      workflowId: job.workflowId,
      kind: 'image',
      path,
      metadata: {
        timestamp: '2026-10-01T00:00:00Z',
        originalUrl: 'a.png',
        promptId: job.promptId,
        destination: job.destination,
      },
    });
    usePendingJobsStore.getState().removeJob(job.serverId, job.promptId, job.destination);
    return [path];
  });
  const run = shell();
  const result = await run('portal workflow run portrait --wait --timeout 10');
  expect(result.stderr).toBe('');
  expect(result.json).toEqual({
    promptId,
    server: 'Studio GPU',
    status: 'success',
    outputs: [{ nodeId: '9', kind: 'images', filename: 'ComfyUI_0001.png', type: 'output' }],
    savedToGallery: 1,
  });
  expect(finalizeJob).toHaveBeenCalledWith(expect.objectContaining({ promptId, serverId: 'srv' }), expect.anything());
  expect(reconcileAll).not.toHaveBeenCalled();
});

test('a rejected prompt removes its job record', async () => {
  const body = JSON.stringify({ node_errors: { '8': { errors: [{ message: 'missing node' }] } } });
  (getClient as jest.Mock).mockReturnValue({
    queuePrompt: jest.fn().mockRejectedValue(new PromptRejectedError('missing node', body)),
  });
  const run = shell();
  const result = await run('portal workflow run portrait');
  expect(result.exitCode).toBe(1);
  expect(result.stderr).toContain(body);
  expect(usePendingJobsStore.getState().jobs).toEqual([]);
  expect(reconcileAll).not.toHaveBeenCalled();
});

test('an aborted connection check before sending leaves no Agent job to recover', async () => {
  (getClient as jest.Mock).mockReturnValue({
    queuePrompt: jest.fn().mockRejectedValue(new GenerationAbortedError('Server connection changed')),
  });
  const result = await shell()('portal workflow run portrait');
  expect(result.exitCode).toBe(4);
  expect(result.stderr).toMatch(/connection changed/i);
  expect(usePendingJobsStore.getState().jobs).toEqual([]);
  expect(reconcileAll).not.toHaveBeenCalled();
});

test.each(['preparing', 'persisting'])('a change of address while %s aborts before submission', async (stage) => {
  const queuePrompt = jest.fn();
  (getClient as jest.Mock).mockReturnValue({ queuePrompt });
  const move = () => useServersStore.setState({ servers: [{ ...server, host: 'b.invalid', tokenSlot: 'other' }] });
  const spy =
    stage === 'preparing'
      ? jest.spyOn(runPrompt, 'prepareRunPrompt').mockImplementationOnce(async (_serverId, _workflowId, prompt) => {
          move();
          return { prompt, refusal: null };
        })
      : jest.spyOn(pendingJobStorage, 'flush').mockImplementationOnce(async () => {
          move();
        });
  try {
    const result = await shell()('portal workflow run portrait --wait --timeout 10');
    expect(result.exitCode).toBe(4);
    expect(result.stderr).toContain('Server connection changed');
    expect(queuePrompt).not.toHaveBeenCalled();
    expect(usePendingJobsStore.getState().jobs).toEqual([]);
  } finally {
    spy.mockRestore();
  }
});

test.each(['submitting', 'polling', 'replacing the token'])(
  'a connection change while %s cannot attribute a matching result to the new server',
  async (stage) => {
    const source = { ...server, tokenSlot: 'original', token: 'fake-original' };
    useServersStore.setState({ servers: [source] });
    const move = () =>
      useServersStore.setState({
        servers: [
          stage === 'replacing the token'
            ? { ...source, token: 'fake-replacement' }
            : { ...source, host: 'b.invalid', tokenSlot: 'other', token: 'fake-replacement' },
        ],
      });
    const queuePrompt = jest.fn(async () => {
      if (stage === 'submitting') move();
      return 'same';
    });
    const getHistory = jest.fn(async () => {
      move();
      return { same: { status: { completed: true, status_str: 'success' }, outputs: {} } };
    });
    (getClient as jest.Mock).mockReturnValue({ queuePrompt, getHistory });
    const result = await shell()('portal workflow run portrait --wait --timeout 10');
    expect(result.exitCode).toBe(4);
    expect(queuePrompt).toHaveBeenCalledTimes(1);
    expect(getHistory).toHaveBeenCalledTimes(stage === 'submitting' ? 0 : 1);
    expect(finalizeJob).not.toHaveBeenCalled();
    const jobs = usePendingJobsStore.getState().jobs;
    expect(jobs).toEqual([expect.objectContaining({ promptId: 'same', destination: 'original' })]);
    expect(JSON.stringify([result, jobs])).not.toMatch(/fake-original|fake-replacement|10\.0\.0\.5|b\.invalid/);
  },
);

test('a rename during submission preserves the destination of the accepted job', async () => {
  const source = { ...server, tokenSlot: 'original', token: 'fake-original' };
  useServersStore.setState({ servers: [source] });
  (getClient as jest.Mock).mockReturnValue({
    queuePrompt: async () => {
      useServersStore.setState({ servers: [{ ...source, name: 'New name' }] });
      return 'same';
    },
    getHistory: async () => ({ same: { status: { completed: true, status_str: 'success' }, outputs: {} } }),
  });
  (finalizeJob as jest.Mock).mockResolvedValue([]);
  const result = await shell()('portal workflow run portrait --wait --timeout 10');
  expect(result.exitCode).toBe(0);
  expect(finalizeJob).toHaveBeenCalledWith(
    expect.objectContaining({ destination: 'original', serverId: 'srv', promptId: 'same' }),
    expect.anything(),
  );
});
