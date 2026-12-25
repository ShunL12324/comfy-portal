import * as compaction from '@/features/ai-assistant/compaction';
import { providerStatusMessage } from '@/features/ai-assistant/provider-error';
import { chatRuntime, disposeChatRuntime, type ChatHost } from '@/features/ai-assistant/chat-runtime';
import { AGENT_SCOPE, listConversations } from '@/features/ai-assistant/conversations';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { useChatInboxStore } from '@/features/ai-assistant/stores/chat-inbox-store';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { APICallError, isStepCount, ToolLoopAgent, type LanguageModel } from 'ai';
import { useAgentConversationStore } from '@/features/ai-assistant/stores/agent-conversation-store';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { MockLanguageModelV4 } from 'ai/test';

jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn(), error: jest.fn(), success: jest.fn() } }));

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

/** A model whose every answer waits for `release(text)`, so a test decides when each turn ends. */
function gatedModel() {
  const waiting: ((text: string) => void)[] = [];
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      const text = await new Promise<string>((resolve) => waiting.push(resolve));
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of [
              { type: 'stream-start', warnings: [] },
              { type: 'text-start', id: 't' },
              { type: 'text-delta', id: 't', delta: text },
              { type: 'text-end', id: 't' },
              { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
            ])
              controller.enqueue(part);
            controller.close();
          },
        }),
      } as never;
    },
  });
  return {
    model,
    prompts,
    /** Answer the oldest waiting request. */
    release: (text: string) => waiting.shift()?.(text),
    get waiting() {
      return waiting.length;
    },
  };
}

const hostFor = (model: LanguageModel): ChatHost => ({
  createAgent: (_provider, hooks) =>
    new ToolLoopAgent({ model, stopWhen: isStepCount(2), prepareStep: hooks.prepareStep }),
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await settle();
  expect(check()).toBe(true);
}

const texts = (id: string) =>
  (useChatSessionStore.getState().sessions[`${AGENT_SCOPE}:${id}`]?.messages ?? []).map((message) =>
    message.parts.map((part) => (part.type === 'text' ? part.text : '')).join(''),
  );

beforeEach(() => {
  useAIAssistantStore.setState({
    provider: { id: 'p', type: 'openai', name: 'Test', apiKey: 'k', modelName: 'gpt-test', temperature: 0 },
  });
  useChatSessionStore.setState({ sessions: {} });
  useAgentActivityStore.setState({ runs: {} });
});

test('a turn runs to the end with no view showing it, and is saved', async () => {
  const gate = gatedModel();
  const runtime = chatRuntime({ scope: AGENT_SCOPE, id: 'c1' }, hostFor(gate.model));
  await runtime.send('list offers');
  await until(() => gate.waiting === 1);
  expect(useAgentActivityStore.getState().runs.c1).toMatchObject({ conversationId: 'c1', title: 'list offers' });

  gate.release('Three offers.');
  await until(() => !runtime.busy && texts('c1').length === 2);
  expect(texts('c1')).toEqual(['list offers', 'Three offers.']);
  await until(() => !useAgentActivityStore.getState().runs.c1);
});

test('two conversations run at once, each to its own transcript', async () => {
  const gate = gatedModel();
  const first = chatRuntime({ scope: AGENT_SCOPE, id: 'a' }, hostFor(gate.model));
  const second = chatRuntime({ scope: AGENT_SCOPE, id: 'b' }, hostFor(gate.model));
  const views = [first.retain(), second.retain()];
  await first.send('first job');
  await second.send('second job');
  await until(() => gate.waiting === 2);
  expect(first.busy && second.busy).toBe(true);
  expect(Object.keys(useAgentActivityStore.getState().runs).sort()).toEqual(['a', 'b']);

  gate.release('Answer one.');
  gate.release('Answer two.');
  await until(() => !first.busy && !second.busy && texts('a').length === 2 && texts('b').length === 2);
  expect(texts('a')).toEqual(['first job', 'Answer one.']);
  expect(texts('b')).toEqual(['second job', 'Answer two.']);
  views.forEach((release) => release());
});

test('a message queued during the turn goes out after it, though its view has gone', async () => {
  const gate = gatedModel();
  const runtime = chatRuntime({ scope: AGENT_SCOPE, id: 'q' }, hostFor(gate.model));
  const release = runtime.retain();
  await runtime.send('step one');
  await until(() => gate.waiting === 1);
  runtime.queue('then step two');
  release(); // the user switched conversations

  gate.release('One done.');
  await until(() => gate.waiting === 1);
  expect(gate.prompts[1]).toContain('then step two');
  gate.release('Two done.');
  await until(() => texts('q').length === 4);
  expect(texts('q')).toEqual(['step one', 'One done.', 'then step two', 'Two done.']);
  expect(useChatInboxStore.getState().inbox['agent:q']).toBeUndefined();
});

test('deleting a conversation stops its turn', async () => {
  const gate = gatedModel();
  const runtime = chatRuntime({ scope: AGENT_SCOPE, id: 'gone' }, hostFor(gate.model));
  await runtime.send('long job');
  await until(() => gate.waiting === 1);
  disposeChatRuntime({ scope: AGENT_SCOPE, id: 'gone' });
  await until(() => !runtime.busy);
  expect(useAgentActivityStore.getState().runs.gone).toBeUndefined();
  // A later view gets a fresh runtime.
  expect(chatRuntime({ scope: AGENT_SCOPE, id: 'gone' }, hostFor(gate.model))).not.toBe(runtime);
});

test('a compacted conversation drops what its checkpoint summarises, and keeps its title', () => {
  const text = (id: string, role: 'user' | 'assistant', words: string) =>
    ({ id, role, parts: [{ type: 'text', text: words }] }) as never;
  useChatSessionStore.setState({
    sessions: {
      [`${AGENT_SCOPE}:old`]: {
        messages: [
          text('u0', 'user', 'set up a flux server'),
          text('a0', 'assistant', 'done'),
          text('u1', 'user', 'now add a lora'),
          text('a1', 'assistant', 'added'),
        ],
        checkpoint: {
          summary: 'S',
          keepFrom: 'u1',
          tokensBefore: 9,
          tokensAfter: 3,
          at: 0,
          title: 'set up a flux server',
        },
        lastUpdated: 1,
      },
    },
  });
  const gate = gatedModel();
  const runtime = chatRuntime({ scope: AGENT_SCOPE, id: 'old' }, hostFor(gate.model));
  // Loaded: the summarised turn is gone from the chat and from storage.
  expect(runtime.chat.messages.map((message) => message.id)).toEqual(['u1', 'a1']);
  expect(texts('old')).toEqual(['now add a lora', 'added']);
  // Conversation history still lists it under its first title.
  expect(listConversations(useChatSessionStore.getState().sessions)[0].title).toBe('set up a flux server');
  disposeChatRuntime({ scope: AGENT_SCOPE, id: 'old' });
});

test('failed attachment save reports no send, so the composer keeps its draft for retry', async () => {
  const gate = gatedModel();
  const save = jest.fn().mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValueOnce([]);
  const session = { scope: AGENT_SCOPE, id: 'attachment-error' };
  const host = { ...hostFor(gate.model), attachments: { save, note: () => '' } };
  const runtime = chatRuntime(session, host);
  const release = runtime.retain();
  const files = [{ id: 'a', name: 'notes.txt', uri: 'file:///tmp/notes.txt', mediaType: 'text/plain' }];
  await expect(runtime.send('read it', files)).resolves.toBe(false);
  expect(runtime.chat.messages).toHaveLength(0);
  expect(gate.waiting).toBe(0);
  await expect(runtime.send('read it', files)).resolves.toBe(true);
  await until(() => gate.waiting === 1);
  gate.release('Done');
  await until(() => !runtime.busy && texts(session.id).length === 2);
  expect(texts(session.id)).toEqual(['read it', 'Done']);
  release();
});

test('a second submit cannot race a file save and deleting the chat invalidates the first send', async () => {
  const gate = gatedModel();
  let finish!: () => void;
  const save = jest.fn(
    () =>
      new Promise<[]>((resolve) => {
        finish = () => resolve([]);
      }),
  );
  const session = { scope: AGENT_SCOPE, id: 'attachment-race' };
  const runtime = chatRuntime(session, { ...hostFor(gate.model), attachments: { save, note: () => '' } });
  const release = runtime.retain();
  const files = [{ id: 'a', name: 'notes.txt', uri: 'file:///tmp/notes.txt', mediaType: 'text/plain' }];
  const first = runtime.send('read it', files);
  await expect(runtime.send('read it', files)).resolves.toBe(false);
  await expect(runtime.send('example')).resolves.toBe(false);
  expect(save).toHaveBeenCalledTimes(1);
  runtime.clear();
  finish();
  await expect(first).resolves.toBe(false);
  expect(gate.prompts).toEqual([]);
  expect(texts(session.id)).toEqual([]);
  release();
});

test('an old attachment finally cannot clear activity after deleting and reopening the same server conversation', async () => {
  const session = { scope: AGENT_SCOPE, id: 'server:studio' };
  const gate = gatedModel();
  let finish!: () => void;
  const save = () =>
    new Promise<[]>((resolve) => {
      finish = () => resolve([]);
    });
  const old = chatRuntime(session, { ...hostFor(gate.model), attachments: { save, note: () => '' } });
  const release = old.retain();
  const first = old.send('do not send', [
    { id: 'a', name: 'old.txt', uri: 'file:///old.txt', mediaType: 'text/plain' },
  ]);
  useAgentConversationStore.getState().remove(session.id);
  release();
  const current = chatRuntime(session, hostFor(gate.model));
  const releaseCurrent = current.retain();
  await current.send('only the new request');
  await until(() => gate.waiting === 1);
  const run = useAgentActivityStore.getState().runs[session.id];
  expect(run?.title).toBe('only the new request');
  finish();
  await expect(first).resolves.toBe(false);
  expect(useAgentActivityStore.getState().runs[session.id]).toBe(run);
  expect(chatRuntime(session, hostFor(gate.model))).toBe(current);
  expect(gate.prompts).toHaveLength(1);
  expect(gate.prompts[0]).not.toContain('do not send');
  gate.release('new reply');
  await until(() => !current.busy && texts(session.id).length === 2);
  expect(texts(session.id)).toEqual(['only the new request', 'new reply']);
  releaseCurrent();
});

test('a stopped background turn restores undelivered notes exactly once after reopening', async () => {
  const session = { scope: AGENT_SCOPE, id: 'server:restore' };
  const gate = gatedModel();
  const runtime = chatRuntime(session, hostFor(gate.model));
  const release = runtime.retain();
  await runtime.send('a job');
  await until(() => gate.waiting === 1);
  await runtime.send('my note');
  runtime.queue('later');
  release();
  runtime.stop();
  await until(() => !runtime.busy && !useChatInboxStore.getState().ended[runtime.key]);
  const current = chatRuntime(session, hostFor(gate.model));
  const leave = current.retain();
  const restore = jest.fn();
  current.attachComposer(restore)();
  current.attachComposer(restore)();
  expect(restore).toHaveBeenCalledTimes(1);
  expect(restore).toHaveBeenCalledWith('my note');
  expect(useChatInboxStore.getState().inbox[current.key].map((note) => note.text)).toEqual(['later']);
  expect(useChatSessionStore.getState().sessions[current.key].interruption).toEqual({ kind: 'stopped' });
  current.clear();
  leave();
  gate.release('ignored');
});

test('the 90-second idle watchdog explains the stop and Retry sends the existing user message once', async () => {
  const session = { scope: AGENT_SCOPE, id: 'timeout' };
  const gate = gatedModel();
  const runtime = chatRuntime(session, hostFor(gate.model));
  const release = runtime.retain();
  const timer = jest.spyOn(global, 'setTimeout');
  try {
    await runtime.send('slow request');
    await until(() => gate.waiting === 1);
    const expiry = timer.mock.calls.findLast(([, ms]) => ms === 90000)?.[0];
    expect(expiry).toEqual(expect.any(Function));
    (expiry as () => void)();
    await until(
      () => !runtime.busy && useChatSessionStore.getState().sessions[runtime.key]?.interruption?.kind === 'timeout',
    );
    gate.release('late');
    runtime.retry();
    runtime.retry();
    await until(() => gate.waiting === 1);
    gate.release('success');
    await until(() => !runtime.busy && texts(session.id).length === 2);
    expect(texts(session.id)).toEqual(['slow request', 'success']);
    expect(gate.prompts).toHaveLength(2);
    expect(useChatSessionStore.getState().sessions[runtime.key].interruption).toBeUndefined();
  } finally {
    timer.mockRestore();
    release();
  }
});

test.each([true, false])('a late provider refusal marks only the tested key, replaced = %s', async (replace) => {
  const session = { scope: AGENT_SCOPE, id: 'rejected-' + replace };
  const logs = [jest.spyOn(console, 'error'), jest.spyOn(console, 'warn'), jest.spyOn(console, 'log')];
  const sentinel = 'test-response-must-never-appear-49017';
  let reject!: (error: Error) => void;
  const model = new MockLanguageModelV4({
    doStream: () =>
      new Promise<never>((_, fail) => {
        reject = fail;
      }),
  });
  useKeyIndexStore.getState().put('ai.openai', { state: 'valid' });
  const runtime = chatRuntime(session, hostFor(model));
  const release = runtime.retain();
  await runtime.send('hello');
  await until(() => !!reject);
  if (replace) useKeyIndexStore.getState().put('ai.openai', { state: 'valid' });
  reject(
    new APICallError({
      statusCode: 401,
      message: 'raw secret error',
      responseBody: JSON.stringify({ detail: sentinel }),
      url: 'https://invalid.example/chat',
      requestBodyValues: {},
    }),
  );
  await until(() => !runtime.busy && !!useChatSessionStore.getState().sessions[runtime.key]);
  expect(useKeyIndexStore.getState().entries['ai.openai']?.state).toBe(replace ? 'valid' : 'rejected');
  expect(useChatSessionStore.getState().sessions[runtime.key].interruption).toEqual({ kind: 'error', status: 401 });
  expect(JSON.stringify(useChatSessionStore.getState().sessions[runtime.key])).not.toContain('raw secret error');
  expect(providerStatusMessage(401)).toMatch(/credentials/i);
  expect(runtime.providerConfigError).toBe(true);
  expect(runtime.chat.error?.message).toMatch(/credentials/i);
  expect(JSON.stringify(useChatSessionStore.getState().sessions[runtime.key])).not.toContain(sentinel);
  const next = gatedModel();
  expect(chatRuntime(session, hostFor(next.model))).toBe(runtime);
  runtime.retry();
  await until(() => next.waiting === 1);
  expect(next.prompts[0]).not.toContain(sentinel);
  expect(next.prompts[0]).not.toContain('raw secret error');
  next.release('success');
  await until(() => !runtime.busy && texts(session.id).length === 2);
  expect(texts(session.id)).toEqual(['hello', 'success']);
  expect(JSON.stringify(useChatSessionStore.getState().sessions[runtime.key])).not.toContain(sentinel);
  for (const logger of logs) {
    expect(logger).not.toHaveBeenCalled();
    logger.mockRestore();
  }
  release();
});

test('a delayed compaction cannot replace a newly opened conversation with the same ID', async () => {
  const session = { scope: AGENT_SCOPE, id: 'server:summary' };
  const gate = gatedModel();
  const old = chatRuntime(session, hostFor(gate.model));
  let finish!: (summary: compaction.Checkpoint) => void;
  const compact = jest.spyOn(compaction, 'compact').mockImplementationOnce(
    () =>
      new Promise<compaction.Checkpoint>((resolve) => {
        finish = resolve;
      }),
  );
  const pending = old.compactNow();
  expect(useChatInboxStore.getState().compacting[old.key]).toBe(true);
  useAgentConversationStore.getState().remove(session.id);
  const current = chatRuntime(session, hostFor(gate.model));
  const release = current.retain();
  try {
    await current.send('new conversation');
    await until(() => gate.waiting === 1);
    const active = useAgentActivityStore.getState().runs[session.id];
    finish({ summary: 'obsolete', keepFrom: 'wrong', tokensBefore: 10, tokensAfter: 1, at: 1 });
    await pending;
    expect(useAgentActivityStore.getState().runs[session.id]).toBe(active);
    expect(useChatSessionStore.getState().sessions[current.key]?.checkpoint).toBeUndefined();
    gate.release('new response');
    await until(() => !current.busy && texts(session.id).length === 2);
    expect(texts(session.id)).toEqual(['new conversation', 'new response']);
  } finally {
    compact.mockRestore();
    release();
  }
});

test('compaction failure logs a generic warning with no response body', async () => {
  const session = { scope: AGENT_SCOPE, id: 'summary-error' };
  const runtime = chatRuntime(session, hostFor(gatedModel().model));
  const leave = runtime.retain();
  const compact = jest.spyOn(compaction, 'compact').mockRejectedValueOnce(new Error('private mock response'));
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await runtime.compactNow();
    expect(warn.mock.calls).toEqual([['[agent-chat] compaction failed']]);
  } finally {
    warn.mockRestore();
    compact.mockRestore();
    leave();
  }
});
