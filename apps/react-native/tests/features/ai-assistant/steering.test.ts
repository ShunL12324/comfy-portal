import { createSteeringStep, splitAtSteers, splitTurn, type SteerDelivery } from '@/features/ai-assistant/steering';
import {
  convertToModelMessages,
  DirectChatTransport,
  isStepCount,
  readUIMessageStream,
  tool,
  ToolLoopAgent,
  type ModelMessage,
  type UIMessage,
} from 'ai';
import { convertArrayToReadableStream, MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};
const toolStep = (id: string) => ({
  stream: convertArrayToReadableStream([
    { type: 'stream-start' as const, warnings: [] },
    { type: 'tool-call' as const, toolCallId: id, toolName: 'run', input: JSON.stringify({ command: id }) },
    { type: 'finish' as const, finishReason: { unified: 'tool-calls' as const, raw: undefined }, usage },
  ]),
});
const textStep = (text: string) => ({
  stream: convertArrayToReadableStream([
    { type: 'stream-start' as const, warnings: [] },
    { type: 'text-start' as const, id: 't' },
    { type: 'text-delta' as const, id: 't', delta: text },
    { type: 'text-end' as const, id: 't' },
    { type: 'finish' as const, finishReason: { unified: 'stop' as const, raw: undefined }, usage },
  ]),
});

/** A turn of three steps (two commands, then an answer), with `inbox` drained before each step. */
async function runTurn(inboxAt: Record<number, string[]>) {
  const prompts: unknown[] = [];
  const steps = [toolStep('first'), toolStep('second'), textStep('All done.')];
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      prompts.push(options.prompt);
      return steps[prompts.length - 1] as never;
    },
  });
  const deliveries: SteerDelivery[] = [];
  let step = 0;
  const agent = new ToolLoopAgent({
    model,
    tools: {
      run: tool({ inputSchema: z.object({ command: z.string() }), execute: async ({ command }) => `ran ${command}` }),
    },
    stopWhen: isStepCount(5),
    prepareStep: createSteeringStep((stepNumber) => {
      const notes = inboxAt[step++] ?? [];
      if (!notes.length) return undefined;
      const delivery = { step: stepNumber, ids: notes.map((_, index) => `${step}-${index}`), text: notes.join('\n\n') };
      deliveries.push(delivery);
      return delivery;
    }),
  });
  const user: UIMessage = { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Set it up' }] };
  const stream = await new DirectChatTransport({ agent }).sendMessages({
    trigger: 'submit-message',
    chatId: 'c',
    messageId: undefined,
    messages: [user] as never,
    abortSignal: undefined,
  });
  let reply: UIMessage | undefined;
  for await (const message of readUIMessageStream({ stream })) reply = message;
  return { prompts, deliveries, transcript: [user, reply!] };
}

const roles = (prompt: unknown) =>
  (prompt as ModelMessage[]).map((message) =>
    message.role === 'user' && Array.isArray(message.content)
      ? `user:${message.content.map((part) => ('text' in part ? part.text : '')).join('')}`
      : message.role,
  );

test('a steer reaches the model after the tool results, and stays for later steps', async () => {
  const { prompts, deliveries } = await runTurn({ 1: ['Use RunPod instead'] });
  expect(roles(prompts[0])).toEqual(['user:Set it up']);
  expect(roles(prompts[1])).toEqual(['user:Set it up', 'assistant', 'tool', 'user:Use RunPod instead']);
  expect(roles(prompts[2])).toEqual([
    'user:Set it up',
    'assistant',
    'tool',
    'user:Use RunPod instead',
    'assistant',
    'tool',
  ]);
  expect(deliveries).toEqual([{ step: 1, ids: ['2-0'], text: 'Use RunPod instead' }]);
});

test('the split transcript replays to the model in the order it saw', async () => {
  const { prompts, deliveries, transcript } = await runTurn({ 1: ['Use RunPod instead'], 2: ['and 48 GB', 'please'] });
  const split = splitTurn(transcript, deliveries);
  expect(split.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
  expect(split[1].id).toBe(transcript[1].id);
  const replayed = await convertToModelMessages(split);
  // What the third step was sent, plus that step's answer.
  expect(roles(replayed)).toEqual([...roles(prompts[2]), 'assistant']);
  expect(roles(replayed)).toContain('user:and 48 GB\n\nplease');
});

test('a steer before the first step follows the user message; a stopped turn keeps its steers', () => {
  const reply: UIMessage = {
    id: 'a',
    role: 'assistant',
    parts: [{ type: 'step-start' }, { type: 'text', text: 'ok' }],
  };
  const delivery = { step: 0, ids: ['x'], text: 'also check the disk' };
  expect(splitAtSteers(reply, [delivery]).map((message) => [message.role, message.id])).toEqual([
    ['user', 'steer-x'],
    ['assistant', 'a-1'],
  ]);
  const user: UIMessage = { id: 'u', role: 'user', parts: [{ type: 'text', text: 'go' }] };
  expect(splitTurn([user], [delivery]).map((message) => message.id)).toEqual(['u', 'steer-x']);
  expect(splitTurn([user, reply], [])).toEqual([user, reply]);
});
