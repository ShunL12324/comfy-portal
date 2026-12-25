import { DirectChatTransport, isStepCount, readUIMessageStream, ToolLoopAgent } from 'ai';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import {
  createWorkflowTools,
  serializeWorkflowIndex,
  type WorkflowToolsContext,
} from '@/features/ai-assistant/tools/workflow-tools';
import { workflowReview, WorkflowReview } from '@/features/ai-assistant/tools/workflow-review';
import type { NodeInputUpdate } from '@/features/workflow/stores/workflow-store';
import type { Workflow } from '@/features/workflow/types';

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (algorithm: string, text: string) =>
    jest.requireActual('node:crypto').createHash(algorithm).update(text).digest('hex'),
}));

function graph(): Workflow {
  return {
    '57': {
      id: '57',
      class_type: 'KSampler',
      _meta: { title: 'High noise' },
      inputs: { cfg: 6, steps: 12, model: ['2', 0] },
    },
    '2': {
      id: '2',
      class_type: 'Loader',
      _meta: undefined,
      inputs: { name: 'test', api_key: 'private', hf_token: 'private' },
    },
  };
}

const call = (toolCallId: string, abortSignal?: AbortSignal) => ({
  toolCallId,
  messages: [],
  abortSignal,
  context: {},
});

function setup(inputSpec?: WorkflowToolsContext['inputSpec']) {
  let data: Workflow | undefined = graph();
  const review = new WorkflowReview();
  let connection: ReturnType<WorkflowToolsContext['getConnection']> = {
    id: 's',
    host: 'private.example.com',
    port: 8188,
    token: 'private access',
    useSSL: 'Never',
  };
  const update = (updates: NodeInputUpdate[]) => {
    for (const { nodeId, inputKey, value } of updates) {
      if (!data) throw new Error('Removed workflow');
      const node = data[nodeId];
      data = { ...data, [nodeId]: { ...node, inputs: { ...node.inputs, [inputKey]: value } } };
    }
  };
  const write = jest.fn(update);
  const tools = createWorkflowTools({
    getWorkflowData: () => data,
    getConnection: () => connection,
    updateNodeInputs: write,
    review,
    inputSpec,
  });
  const read = async (node_id: string) =>
    JSON.parse(String(await tools.read_workflow.execute!({ node_id }, call('read'))));
  const changes = async () => {
    const { rev } = await read('57');
    return [
      { node_id: '57', input_key: 'cfg', value: 6.5, rev },
      { node_id: '57', input_key: 'steps', value: 15, rev },
    ];
  };
  const reviewReady = () =>
    new Promise<void>((resolve) => {
      const off = review.subscribe(() => {
        if (review.waiting) {
          off();
          resolve();
        }
      });
    });
  return {
    tools,
    read,
    changes,
    review,
    write,
    reviewReady,
    update,
    get: () => data!,
    changeConnection: (patch: Partial<NonNullable<typeof connection>>) => {
      connection = { ...connection!, ...patch };
    },
    remove: () => {
      data = undefined;
    },
  };
}

test('a read identifies the wire and hides credentials, and a linked input cannot be overwritten', async () => {
  const s = setup();
  const node = await s.read('57');
  expect(node.connections).toEqual([{ input: 'model', nodeId: '2', output: 0 }]);
  expect((await s.read('2')).inputs).toEqual({ name: 'test' });
  expect(serializeWorkflowIndex(s.get())).not.toMatch(/private|api_key|hf_token/);
  const result = await s.tools.update_node_input.execute!(
    { node_id: '57', input_key: 'model', value: 'oops', rev: node.rev },
    call('edit'),
  );
  expect(result).toContain('connected');
  expect(s.write).not.toHaveBeenCalled();
});

test('one stale revision rejects all changes, including valid ones', async () => {
  const s = setup();
  const updates = await s.changes();
  updates[1].rev = 'stale';
  const result = await s.tools.batch_update_nodes.execute!({ updates }, call('edit'));
  expect(result).toContain('No edits');
  expect(s.write).not.toHaveBeenCalled();
  expect(s.review.history.peek()).toBeUndefined();
});

test('a manual change during asynchronous validation rejects the entire batch', async () => {
  const s = setup(async (_, key) => {
    if (key === 'steps') s.update([{ nodeId: '57', inputKey: 'cfg', value: 9 }]);
    return undefined;
  });
  const result = await s.tools.batch_update_nodes.execute!({ updates: await s.changes() }, call('edit'));
  expect(result).toContain('Read it again');
  expect(s.get()['57'].inputs).toMatchObject({ cfg: 9, steps: 12 });
  expect(s.write).not.toHaveBeenCalled();
});

test('a manual change made during review is kept even if an old Apply button is pressed', async () => {
  const s = setup();
  const ready = s.reviewReady();
  const pending = s.tools.batch_update_nodes.execute!({ updates: await s.changes() }, call('edit'));
  await ready;
  expect(s.write).not.toHaveBeenCalled();
  s.update([{ nodeId: '57', inputKey: 'cfg', value: 9 }]);
  s.review.decide('edit', 'accept');
  expect(await pending).toContain('No edits');
  expect(s.get()['57'].inputs).toMatchObject({ cfg: 9, steps: 12 });
  expect(s.write).not.toHaveBeenCalled();
});

test('approved batch commits once and Undo preserves unrelated inputs and nodes', async () => {
  const s = setup();
  const ready = s.reviewReady();
  const pending = s.tools.batch_update_nodes.execute!({ updates: await s.changes() }, call('edit'));
  await ready;
  expect(s.review.get('edit')).toMatchObject({
    kind: 'edit',
    changes: [
      { before: 6, after: 6.5 },
      { before: 12, after: 15 },
    ],
  });
  s.review.decide('edit', 'accept');
  s.review.decide('edit', 'accept');
  await pending;
  expect(s.get()['57'].inputs).toMatchObject({ cfg: 6.5, steps: 15 });
  expect(s.write).toHaveBeenCalledTimes(1);
  s.update([
    { nodeId: '57', inputKey: 'seed', value: 99 },
    { nodeId: '2', inputKey: 'name', value: 'changed' },
  ]);
  await s.tools.undo.execute!({}, call('undo'));
  expect(s.write).toHaveBeenCalledTimes(2);
  expect(s.get()['57'].inputs).toMatchObject({ cfg: 6, steps: 12, seed: 99 });
  expect(s.get()['2'].inputs.name).toBe('changed');
  expect(s.review.history.peek()).toBeUndefined();
});

test('undo refuses to overwrite one newer hand edit and leaves the rest of the batch in place', async () => {
  const s = setup();
  const ready = s.reviewReady();
  const pending = s.tools.batch_update_nodes.execute!({ updates: await s.changes() }, call('edit'));
  await ready;
  s.review.decide('edit', 'accept');
  await pending;
  s.update([{ nodeId: '57', inputKey: 'steps', value: 40 }]);
  expect(await s.tools.undo.execute!({}, call('undo'))).toContain('kept');
  expect(s.get()['57'].inputs).toMatchObject({ cfg: 6.5, steps: 40 });
  expect(s.write).toHaveBeenCalledTimes(1);
});

test('a removed binding, aborted turn or stale run never generates', async () => {
  const s = setup();
  const run = jest.fn();
  s.review.bindRun(run);
  const abort = new AbortController();
  const cancelled = s.tools.run_workflow.execute!({}, call('run1', abort.signal));
  abort.abort();
  expect(await cancelled).toContain('cancelled');
  expect(s.review.waiting).toBe(false);
  const stale = s.tools.run_workflow.execute!({}, call('run2'));
  s.update([{ nodeId: '57', inputKey: 'steps', value: 40 }]);
  s.review.decide('run2', 'accept');
  expect(await stale).toContain('changed');
  const missing = s.tools.run_workflow.execute!({}, call('run3'));
  s.remove();
  s.review.decide('run3', 'accept');
  await missing;
  expect(run).not.toHaveBeenCalled();
});

test('a submitted generation uses the currently bound handler once, with no cross-session fallback', async () => {
  const s = setup();
  const run = jest.fn();
  const unbind = s.review.bindRun(run);
  const pending = s.tools.run_workflow.execute!({}, call('run'));
  expect(run).not.toHaveBeenCalled();
  s.review.decide('run', 'accept');
  s.review.decide('run', 'accept');
  await pending;
  expect(run).toHaveBeenCalledTimes(1);
  const stale = s.tools.run_workflow.execute!({}, call('next'));
  unbind();
  s.review.decide('next', 'accept');
  expect(await stale).toContain('Nothing was submitted');
  expect(run).toHaveBeenCalledTimes(1);
});

test('returning to the same server and workflow restores the review, switching either starts separate undo history', () => {
  const original = workflowReview('server', 'workflow');
  expect(workflowReview('server', 'workflow')).toBe(original);
  expect(workflowReview('other', 'workflow').history).not.toBe(original.history);
  expect(workflowReview('server', 'another').history).not.toBe(original.history);
});

test('invalid combinations, unbounded numbers and disallowed ranges never become proposals', async () => {
  const s = setup(async () => ({ kind: 'int', min: 1, max: 100 }));
  const [, step] = await s.changes();
  for (const value of [0, 1.25, 'Infinity', 101]) {
    expect(await s.tools.update_node_input.execute!({ ...step, value }, call('edit'))).toContain('Invalid value');
  }
  expect(s.review.waiting).toBe(false);
  expect(s.write).not.toHaveBeenCalled();
});

test('the real chat transport streams a reviewable tool card before waiting for Apply', async () => {
  const s = setup();
  const [update] = await s.changes();
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 },
  };
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: 'stream-start' as const, warnings: [] },
        {
          type: 'tool-call' as const,
          toolCallId: 'edit',
          toolName: 'update_node_input',
          input: JSON.stringify(update),
        },
        { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage },
      ]),
    }),
  });
  const agent = new ToolLoopAgent({ model, tools: s.tools, stopWhen: isStepCount(1) });
  const ready = s.reviewReady();
  const stream = await new DirectChatTransport({ agent }).sendMessages({
    trigger: 'submit-message',
    chatId: 'workflow',
    messageId: undefined,
    messages: [{ id: 'message', role: 'user', parts: [{ type: 'text', text: 'Tune CFG' }] }],
    abortSignal: undefined,
  });
  const states: string[] = [];
  for await (const message of readUIMessageStream({ stream })) {
    for (const part of message.parts) {
      if (part.type !== 'tool-update_node_input') continue;
      states.push(part.state);
      if (part.state === 'input-available' && !s.write.mock.calls.length) {
        await ready;
        expect(s.review.get(part.toolCallId)?.kind).toBe('edit');
        s.review.decide(part.toolCallId, 'accept');
      }
    }
  }
  expect(states).toContain('input-available');
  expect(states).toContain('output-available');
  expect(s.write).toHaveBeenCalledTimes(1);
});

test.each([{ host: 'other.example.com' }, { port: 9191 }, { useSSL: 'Always' as const }, { token: 'replacement' }])(
  'reopening after changing connection %o invalidates a pending generation',
  async (patch) => {
    const s = setup();
    const detach = s.review.bindRun(jest.fn());
    const pending = s.tools.run_workflow.execute!({}, call('run'));
    const proposal = s.review.get('run');
    expect(JSON.stringify(proposal)).not.toMatch(/private\.example|private access|8188/);
    detach();
    s.changeConnection(patch);
    const newRun = jest.fn();
    s.review.bindRun(newRun);
    s.review.decide('run', 'accept');
    const result = await pending;
    expect(result).toContain('connection changed');
    expect(result).not.toMatch(/private|replacement|example|8188/);
    expect(newRun).not.toHaveBeenCalled();
  },
);

test('reopening the same target with a fresh server object submits once through the active view', async () => {
  const s = setup();
  const oldRun = jest.fn();
  const detach = s.review.bindRun(oldRun);
  const pending = s.tools.run_workflow.execute!({}, call('run'));
  detach();
  s.changeConnection({});
  const activeRun = jest.fn();
  s.review.bindRun(activeRun);
  s.review.decide('run', 'accept');
  expect(await pending).toContain('Generation requested');
  expect(oldRun).not.toHaveBeenCalled();
  expect(activeRun).toHaveBeenCalledTimes(1);
});

test('A to B to A invalidates an earlier confirmation while a fresh confirmation at either new slot submits once', async () => {
  const s = setup();
  const run = jest.fn();
  s.review.bindRun(run);
  const pending = s.tools.run_workflow.execute!({}, call('old'));
  s.changeConnection({ host: 'other.example.com', tokenSlot: 'marker-b' });
  s.changeConnection({ host: 'private.example.com', tokenSlot: 'marker-a2' });
  s.review.decide('old', 'accept');
  expect(await pending).toContain('connection changed');
  expect(run).not.toHaveBeenCalled();
  for (const [id, target] of [
    ['a2', 'private.example.com'],
    ['b2', 'other.example.com'],
  ]) {
    s.changeConnection({ host: target, tokenSlot: 'marker-' + id });
    const fresh = s.tools.run_workflow.execute!({}, call(id));
    expect(JSON.stringify(s.review.get(id))).not.toMatch(/marker-|tokenSlot|private|example/);
    s.review.decide(id, 'accept');
    s.review.decide(id, 'accept');
    const result = await fresh;
    expect(result).toContain('Generation requested');
    expect(result).not.toMatch(/marker-|tokenSlot|private|example/);
  }
  expect(run).toHaveBeenCalledTimes(2);
});

test('a stale generation keeps the endpoint and credential out of the transcript and the next model step', async () => {
  const s = setup();
  const run = jest.fn();
  s.review.bindRun(run);
  s.changeConnection({ tokenSlot: 'marker-a' });
  const prompts: unknown[] = [];
  const usage = {
    inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 5, text: 5, reasoning: 0 },
  };
  const model = new MockLanguageModelV4({
    doStream: async ({ prompt }) => {
      prompts.push(prompt);
      const done = prompts.length > 1;
      return {
        stream: convertArrayToReadableStream([
          { type: 'stream-start' as const, warnings: [] },
          ...(done ? [] : [{ type: 'tool-call' as const, toolCallId: 'run', toolName: 'run_workflow', input: '{}' }]),
          {
            type: 'finish' as const,
            finishReason: { unified: done ? ('stop' as const) : ('tool-calls' as const), raw: undefined },
            usage,
          },
        ]),
      };
    },
  });
  const agent = new ToolLoopAgent({ model, tools: s.tools, stopWhen: isStepCount(2) });
  const ready = s.reviewReady();
  const stream = await new DirectChatTransport({ agent }).sendMessages({
    trigger: 'submit-message',
    chatId: 'workflow',
    messageId: undefined,
    abortSignal: undefined,
    messages: [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'Generate' }] }],
  });
  const transcript: string[] = [];
  let decided = false;
  for await (const message of readUIMessageStream({ stream })) {
    transcript.push(JSON.stringify(message));
    if (
      !decided &&
      message.parts.some((part) => part.type === 'tool-run_workflow' && part.state === 'input-available')
    ) {
      await ready;
      decided = true;
      s.changeConnection({ host: 'new.example.com', token: 'replacement', tokenSlot: 'marker-b' });
      s.review.decide('run', 'accept');
    }
  }
  expect(run).not.toHaveBeenCalled();
  expect(prompts).toHaveLength(2);
  for (const record of [JSON.stringify(prompts[1]), transcript.join('')]) {
    expect(record).toContain('connection changed');
    expect(record).not.toMatch(/private|replacement|example|8188|Never|marker-|tokenSlot/);
  }
});

test('choose_node returns only an offered ID and never commits an edit or accepts a retargeted graph', async () => {
  const s = setup();
  const select = () => s.tools.choose_node.execute!({ node_ids: ['57', '2'] }, call('choose'));
  const answer = select();
  s.review.decide('choose', 'accept');
  s.review.decide('choose', { nodeId: 'other' });
  expect(s.review.waiting).toBe(true);
  s.review.decide('choose', { nodeId: '2' });
  expect(await answer).toBe(JSON.stringify({ node_id: '2' }));
  const after = select();
  s.update([{ nodeId: '2', inputKey: 'name', value: 'Other' }]);
  s.review.decide('choose', { nodeId: '57' });
  expect(await after).toMatch(/changed/);
  expect(s.write).not.toHaveBeenCalled();
});

test('a signed media reference is not exposed by read_workflow', async () => {
  const s = setup();
  s.update([{ nodeId: '2', inputKey: 'image', value: 'https://host.invalid/test.png?token=danger' }]);
  const output = await s.read('2');
  expect(output.inputs.image).toBe('Media reference');
  expect(JSON.stringify(output)).not.toMatch(/danger/);
});

test('a run card retains only its own prompt identity, and cannot absorb delayed delivery after clearing', async () => {
  const s = setup();
  const report = jest.fn();
  s.review.bindRun((next) => {
    report(next);
    return true;
  });
  const submit = async () => {
    const decision = s.tools.run_workflow.execute!({}, call('run'));
    s.review.decide('run', 'accept');
    await decision;
    return report.mock.calls.at(-1)![0];
  };
  const publish = await submit();
  const target = { serverId: 's', workflowId: 'w', promptId: 'p', queuedAt: 1 };
  publish({ target, settled: false });
  expect(s.review.receipt('run')).toMatchObject({ target });
  s.review.clear();
  const second = await submit();
  publish({ target, settled: true });
  expect(s.review.receipt('run')).toEqual({ settled: false });
  const next = { ...target, promptId: 'new' };
  second({ target: next, settled: true });
  second({ target, settled: false });
  expect(s.review.receipt('run')).toEqual({ target: next, settled: true });
});
