/**
 * Random seeds change when a run is queued, for every node in the workflow: a node that is unpinned, inside a
 * closed subgraph layer or scrolled out of the list has no mounted card, and its seed must still move.
 */
import { applyRandomSeeds, prepareRunPrompt } from '@/features/workflow/services/run-prompt';
import { startNodeSettings, useNodeDisplayStore, useNodeRead } from '@/features/workflow/stores/node-display-store';
import { useSeedModeStore } from '@/features/workflow/stores/seed-mode-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { Workflow } from '@/features/workflow/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => 'id-' + ++next };
});

const graph = (): Workflow =>
  ({
    '3': { class_type: 'KSampler', inputs: { seed: 1, steps: 20 } },
    '7': { class_type: 'KSampler', inputs: { seed: 2 } },
    '12:4': { class_type: 'RandomNoise', inputs: { noise_seed: 3 } },
    '13': { class_type: 'CLIPTextEncode', inputs: { text: 'harbour' } },
  }) as unknown as Workflow;

let workflowId = '';
beforeAll(startNodeSettings);

beforeEach(async () => {
  await useWorkflowStore.persist.rehydrate();
  useWorkflowStore.setState({ assets: [], bindings: [], workflow: [] });
  useSeedModeStore.setState({ modes: {} });
  useNodeDisplayStore.setState({ displays: {} });
  workflowId = useWorkflowStore
    .getState()
    .addWorkflow({ serverId: 's', name: 'Harbour', data: graph(), addMethod: 'file' });
});

const data = () => useWorkflowStore.getState().workflow.find((record) => record.id === workflowId)!.data;

test('an unpinned node and a node in a subgraph get new seeds although no card is mounted', () => {
  // Node 7 unpinned by the user; 12:4 sits in subgraph 12, whose layer isn't open.
  useNodeDisplayStore.getState().togglePin(workflowId, '7', ['3', '7']);
  let next = 500;
  applyRandomSeeds(workflowId, () => ++next);
  expect(data()['3'].inputs.seed).toBe(501);
  expect(data()['7'].inputs.seed).toBe(502);
  expect(data()['12:4'].inputs.noise_seed).toBe(503);
});

test('changing selection never changes the queued graph, and a pending or failed bypass read never runs silently', async () => {
  const original = data();
  const { togglePin } = useNodeDisplayStore.getState();
  try {
    for (const phase of ['reading', 'failed'] as const) {
      useNodeRead.setState(phase);
      expect((await prepareRunPrompt('s', workflowId, original)).refusal?.message).toMatch(
        /Node settings are unavailable/,
      );
    }
  } finally {
    useNodeRead.setState('ready');
  }
  togglePin(workflowId, '7', ['7']);
  expect((await prepareRunPrompt('s', workflowId, original)).prompt).toBe(original);
  togglePin(workflowId, '12:4', []);
  const prepared = await prepareRunPrompt('s', workflowId, original);
  expect(prepared.refusal).toBeNull();
  expect(prepared.prompt).toBe(original);
  expect(data()).toEqual(graph());
});

test('changes on every run and keeps Fixed seeds', () => {
  useSeedModeStore.getState().setRandom(workflowId, '3', 'seed', false, true);
  let next = 10;
  applyRandomSeeds(workflowId, () => ++next);
  applyRandomSeeds(workflowId, () => ++next);
  expect(data()['3'].inputs.seed).toBe(1);
  expect(data()['7'].inputs.seed).toBe(13);
  expect(data()['12:4'].inputs.noise_seed).toBe(14);
});

test('writes all seeds in one commit and keeps untouched nodes', () => {
  const before = data();
  const commits = jest.fn();
  const unsubscribe = useWorkflowStore.subscribe(commits);
  applyRandomSeeds(workflowId, () => 9);
  unsubscribe();
  expect(commits).toHaveBeenCalledTimes(1);
  expect(data()['13']).toBe(before['13']);
});

test('a choice that matches the default stores nothing', () => {
  const store = useSeedModeStore.getState();
  store.setRandom(workflowId, '3', 'seed', false, true);
  store.setRandom(workflowId, '3', 'seed', true, true);
  expect(useSeedModeStore.getState().modes[workflowId]).toEqual({});
});

test('Restore here also retains the recorded seed until a user explicitly selects Random', () => {
  const restored = useWorkflowStore
    .getState()
    .addWorkflow({ serverId: 's', data: graph(), name: 'Restored', addMethod: 'restored' });
  const value = () => useWorkflowStore.getState().workflow.find((w) => w.id === restored)!.data;
  applyRandomSeeds(restored, () => 420);
  expect(value()).toEqual(graph());
  useSeedModeStore.getState().setRandom(restored, '3', 'seed', true, false);
  applyRandomSeeds(restored, () => 420);
  expect(value()['3'].inputs.seed).toBe(420);
  expect(value()['7'].inputs.seed).toBe(2);
});

test('queueing outside the editor still checks a dangling input with no bypass', async () => {
  const workflow = graph();
  workflow['7'].inputs.model = ['not-present', 0];
  const attempt = await prepareRunPrompt('s', workflowId, workflow);
  expect(attempt.refusal?.title).toBe('Missing input');
  expect(attempt.refusal?.message).toContain('needs a source for Model.');
});
