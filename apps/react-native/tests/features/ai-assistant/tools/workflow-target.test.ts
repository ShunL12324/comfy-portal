import { currentWorkflow, workflowSession, writeWorkflow } from '@/features/ai-assistant/tools/workflow-target';
import { createWorkflowTools } from '@/features/ai-assistant/tools/workflow-tools';
import { workflowReview, type RunConnection } from '@/features/ai-assistant/tools/workflow-review';
import { mountRunDraft, updateRunDraft } from '@/features/workflow/stores/run-draft';
import { useWorkflowStore, type NodeInputUpdate } from '@/features/workflow/stores/workflow-store';
import type { Workflow } from '@/features/workflow/types';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/utils/uuid', () => {
  let serial = 0;
  return { generateUUID: () => String(++serial) };
});
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (algorithm: string, text: string) =>
    jest.requireActual('node:crypto').createHash(algorithm).update(text).digest('hex'),
}));

const graph = (steps: number): Workflow => ({
  '8': { id: '8', class_type: 'KSampler', inputs: { steps, seed: 88 }, _meta: { title: 'Sampler' } },
  '30:1': { id: '30:1', class_type: 'KSampler', inputs: { steps: 50, seed: 33 }, _meta: { title: 'Sampler' } },
});
const call = (toolCallId: string) => ({ toolCallId, messages: [], context: {} });
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const release of cleanup.splice(0)) release();
});

function setup() {
  const serverId = 'live';
  const store = useWorkflowStore.getState();
  const workflowId = store.addWorkflow({ serverId, name: 'Harbour', data: graph(40), addMethod: 'file' });
  const source = { id: 'photo', path: 'same.jpg' },
    other = { id: 'another', path: 'same.jpg' };
  const target = { serverId, workflowId, reuseAssetId: source.id };
  const sibling = { ...target, reuseAssetId: other.id };
  const original = graph(21);
  const before = useWorkflowStore.getState();
  let valid = true;
  const close = mountRunDraft(serverId, workflowId, source, original, () => valid)!;
  cleanup.push(
    close,
    mountRunDraft(serverId, workflowId, other, graph(11), () => true)!,
  );
  const review = workflowReview(serverId, workflowSession(target));
  const getWorkflowData = () => currentWorkflow(target)?.data;
  let server: RunConnection = {
    id: serverId,
    host: 'hidden-address',
    port: 8188,
    useSSL: 'Never',
    token: 'hidden-token',
  };
  const write = jest.fn((updates: NodeInputUpdate[], expected: Workflow) => writeWorkflow(target, updates, expected));
  const tools = createWorkflowTools({ getWorkflowData, getConnection: () => server, updateNodeInputs: write, review });
  const read = async (node_id: string) =>
    JSON.parse(String(await tools.read_workflow.execute!({ node_id }, call('read'))));
  const edit = async () => {
    const updates = await Promise.all(
      ['8', '30:1'].map(async (node_id) => ({
        node_id,
        input_key: 'steps',
        value: 45,
        rev: (await read(node_id)).rev,
      })),
    );
    const ready = new Promise<void>((resolve) => {
      const off = review.subscribe(() => {
        if (review.waiting) {
          off();
          resolve();
        }
      });
    });
    const pending = tools.batch_update_nodes.execute!({ updates }, call('edit'));
    await ready;
    return {
      confirm: () => {
        review.decide('edit', 'accept');
        return pending;
      },
    };
  };
  const manual = (key: string, value: number) =>
    updateRunDraft(serverId, workflowId, source.id, [{ nodeId: '8', inputKey: key, value }]);
  const unaffected = () => {
    expect(original).toEqual(graph(21));
    expect(currentWorkflow(sibling)?.data).toEqual(graph(11));
    expect(useWorkflowStore.getState()).toBe(before);
    expect(currentWorkflow({ serverId, workflowId })?.data).toEqual(graph(40));
  };
  return {
    tools,
    review,
    read,
    manual,
    write,
    close,
    edit,
    getWorkflowData,
    unaffected,
    sibling,
    invalidate: () => {
      valid = false;
    },
    switchConnection: () => {
      server = { ...server, tokenSlot: 'another-destination' };
    },
  };
}

test('one reviewed batch and one undo change only the selected draft, keeping unrelated edits', async () => {
  const s = setup();
  expect((await s.read('8')).inputs.steps).toBe(21);
  expect(s.review).not.toBe(workflowReview('live', workflowSession(s.sibling)));
  expect(s.review).not.toBe(workflowReview('live', s.sibling.workflowId));
  const edit = await s.edit();
  expect(s.write).not.toHaveBeenCalled();
  expect(JSON.stringify(s.review.get('edit'))).not.toMatch(/hidden|8188/);
  expect(await edit.confirm()).toContain('Applied');
  expect(s.write).toHaveBeenCalledTimes(1);
  expect(s.getWorkflowData()!['30:1'].inputs.steps).toBe(45);
  s.manual('seed', 65);
  expect(await s.tools.undo.execute!({}, call('undo'))).toContain('Changes undone');
  expect(s.getWorkflowData()!['8'].inputs).toEqual({ steps: 21, seed: 65 });
  expect(s.getWorkflowData()!['30:1'].inputs.steps).toBe(50);
  s.unaffected();
});
test.each(['manual', 'deleted', 'gone', 'connection', 'refused'])(
  'a pending edit cannot outlive a %s change',
  async (mode) => {
    const s = setup();
    const edit = await s.edit();
    if (mode === 'manual') s.manual('steps', 90);
    if (mode === 'deleted') s.invalidate();
    if (mode === 'gone') s.close();
    if (mode === 'connection') s.switchConnection();
    if (mode === 'refused') s.write.mockReturnValueOnce(false);
    expect(await edit.confirm()).toContain('No edits');
    expect(s.review.history.peek()).toBeUndefined();
    if (mode !== 'deleted' && mode !== 'gone') expect(s.getWorkflowData()).toEqual(graph(mode === 'manual' ? 90 : 21));
    s.unaffected();
  },
);
test.each(['manual', 'refused', 'connection'])('a %s conflict keeps the undo entry and newer values', async (mode) => {
  const s = setup();
  const edit = await s.edit();
  await edit.confirm();
  if (mode === 'manual') s.manual('steps', 60);
  if (mode === 'refused') s.write.mockReturnValueOnce(false);
  if (mode === 'connection') s.switchConnection();
  expect(await s.tools.undo.execute!({}, call('undo'))).not.toContain('Changes undone');
  expect(s.review.history.peek()?.callId).toBe('edit');
  expect(s.getWorkflowData()!['8'].inputs.steps).toBe(mode === 'manual' ? 60 : 45);
  expect(s.getWorkflowData()!['30:1'].inputs.steps).toBe(45);
  s.unaffected();
});
test('Generate requires the same draft, including changes made between tap and submission', async () => {
  const s = setup();
  const generate = jest.fn();
  s.review.bindRun(generate);
  const old = s.tools.run_workflow.execute!({}, call('generate'));
  s.review.decide('generate', 'accept');
  s.manual('steps', 123);
  expect(await old).toContain('Nothing was generated');
  expect(generate).not.toHaveBeenCalled();
  const fresh = s.tools.run_workflow.execute!({}, call('again'));
  s.review.decide('again', 'accept');
  expect(await fresh).toContain('Generation requested');
  expect(generate).toHaveBeenCalledTimes(1);
  s.unaffected();
});
