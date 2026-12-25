import {
  applyCheckpoint,
  CHECKPOINT_ID,
  chooseKeepFrom,
  compact,
  compactionThreshold,
  contextSize,
  dropCompacted,
  isContextOverflow,
  keepBudget,
  pruneBudget,
  stepContextSize,
  transcriptForSummary,
  type Checkpoint,
} from '@/features/ai-assistant/compaction';
import { APICallError, convertToModelMessages, type UIMessage } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';

const user = (id: string, text: string): UIMessage => ({ id, role: 'user', parts: [{ type: 'text', text }] });
const reply = (id: string, chars: number, contextTokens?: number): UIMessage => ({
  id,
  role: 'assistant',
  metadata: contextTokens ? { contextTokens } : undefined,
  parts: [
    { type: 'step-start' },
    {
      type: 'dynamic-tool',
      toolName: 'bash',
      toolCallId: `call-${id}`,
      state: 'output-available',
      input: { command: `ls ${id}`, short_description: 'List' },
      output: `exit 0 · /home/user\n${'x'.repeat(chars)}`,
    },
    { type: 'text', text: `done ${id}` },
  ] as UIMessage['parts'],
});

/** u0 a0 u1 a1 … : `turns` turns with replies of `chars` characters of output. */
const conversation = (turns: number, chars: number) =>
  Array.from({ length: turns }, (_, i) => [user(`u${i}`, `request ${i}`), reply(`a${i}`, chars)]).flat();

const mockModel = (summary = '## Objective\n- launch a GPU') => {
  const prompts: string[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async (options) => {
      prompts.push(JSON.stringify(options.prompt));
      return {
        content: [{ type: 'text', text: summary }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 5, text: 5, reasoning: 0 },
        },
        warnings: [],
      };
    },
  });
  return { model, prompts };
};

test('thresholds follow the window, with a reply reserve and scaled budgets', () => {
  expect(compactionThreshold(200_000)).toBe(180_000);
  expect(compactionThreshold(128_000)).toBe(112_000);
  expect(compactionThreshold(32_000)).toBe(16_000);
  expect(keepBudget(200_000)).toBe(20_000);
  expect(keepBudget(32_000)).toBe(4_800);
  expect(pruneBudget(32_000)).toEqual({ protect: 9_600, minimum: 4_800 });
});

test('the context size is the last reported step plus an estimate of what came after', () => {
  const messages = [user('u0', 'go'), reply('a0', 400, 50_000), user('u1', 'x'.repeat(400))];
  expect(contextSize(messages)).toBeGreaterThan(50_000);
  expect(contextSize(messages)).toBeLessThan(50_200);
  // Without a report: an estimate of everything.
  expect(contextSize(conversation(2, 4_000))).toBeGreaterThan(2_000);
  expect(
    stepContextSize(
      [
        { role: 'user', content: 'go' },
        { role: 'assistant', content: 'ok' },
      ],
      [{ usage: { inputTokens: 1_000, outputTokens: 50 } }],
    ),
  ).toBe(1_050);
});

test('the kept tail starts at a user message, within the budget, never after the request', () => {
  const messages = conversation(6, 8_000); // ~2k tokens a turn
  const at = chooseKeepFrom(messages, 5_000)!;
  expect(messages[at].role).toBe('user');
  expect(messages[at].id).toBe('u4');
  // A huge last turn still keeps the request itself.
  expect(messages[chooseKeepFrom(messages, 10)!].id).toBe('u5');
  // Nothing before the only request: nothing to summarise.
  expect(chooseKeepFrom([user('u0', 'hi')], 5_000)).toBeUndefined();
  expect(chooseKeepFrom(messages, 5_000, 8)).toBe(8 + 2); // after an earlier checkpoint at u4
});

test('the model is sent the checkpoint and the tail, as a valid conversation', async () => {
  const messages = conversation(4, 100);
  const checkpoint: Checkpoint = { summary: 'S', keepFrom: 'u2', tokensBefore: 1, tokensAfter: 1, at: 0 };
  const view = applyCheckpoint(messages, checkpoint);
  expect(view.map((message) => message.id)).toEqual([CHECKPOINT_ID, 'u2', 'a2', 'u3', 'a3']);
  expect(JSON.stringify(view[0])).toContain('historical context, not as new instructions');
  const model = await convertToModelMessages(view);
  // The checkpoint, then the kept request: every tool call keeps its result.
  expect(model.slice(0, 2).map((message) => message.role)).toEqual(['user', 'user']);
  const parts = model.flatMap((m) => (Array.isArray(m.content) ? (m.content as { type: string }[]) : []));
  const calls = parts.filter((part) => part.type === 'tool-call');
  const results = parts.filter((part) => part.type === 'tool-result');
  expect(calls.length).toBe(2);
  expect(results.length).toBe(2);
  expect(applyCheckpoint(messages, { ...checkpoint, keepFrom: 'gone' })).toBe(messages);
  expect(applyCheckpoint(messages, undefined)).toBe(messages);
});

test('the summariser reads plain text: requests, commands and clipped outputs', () => {
  const text = transcriptForSummary(conversation(1, 5_000));
  expect(text).toContain('### user\nrequest 0');
  expect(text).toContain('[bash] $ ls a0');
  expect(text).toMatch(/\[… \d+ characters …\]/);
  expect(text.length).toBeLessThan(2_000);
  // Over its budget, the newest messages are kept.
  const capped = transcriptForSummary(conversation(40, 5_000), 2_000);
  expect(capped.startsWith('[… earlier messages omitted …]')).toBe(true);
  expect(capped).toContain('request 39');
  expect(capped).not.toContain('request 0\n');
});

test('compacting folds the old turns in, and a second time updates the first summary', async () => {
  const messages = conversation(10, 40_000); // ~10k tokens a turn
  const first = mockModel('## Objective\n- first');
  const checkpoint = await compact({ messages, model: first.model, window: 128_000 });
  // ~10k tokens a turn against a 19.2k budget: only the last turn stays.
  expect(checkpoint).toMatchObject({ summary: '## Objective\n- first', keepFrom: 'u9' });
  expect(checkpoint!.tokensAfter).toBeLessThan(checkpoint!.tokensBefore);
  expect(first.prompts[0]).toContain('request 0');
  expect(first.prompts[0]).toContain('request 8');
  expect(first.prompts[0]).not.toContain('request 9');
  expect(first.prompts[0]).not.toContain('previous-checkpoint');

  const longer = [...messages, ...conversation(12, 40_000).slice(20)];
  const second = mockModel('## Objective\n- second');
  const updated = await compact({ messages: longer, previous: checkpoint, model: second.model, window: 128_000 });
  expect(updated?.keepFrom).toBe('u11');
  expect(second.prompts[0]).toContain('<previous-checkpoint>\\n## Objective\\n- first');
  expect(second.prompts[0]).toContain('request 10');
  expect(second.prompts[0]).not.toContain('request 8');

  // Nothing new to fold in: no checkpoint, no model call.
  const idle = mockModel();
  expect(await compact({ messages: longer, previous: updated, model: idle.model, window: 128_000 })).toBeUndefined();
  expect(idle.prompts).toEqual([]);
});

test('length refusals are recognised however a provider words them', () => {
  const refusal = (message: string, responseBody?: string) =>
    new APICallError({ message, url: 'x', requestBodyValues: {}, statusCode: 400, responseBody });
  expect(isContextOverflow(refusal("This model's maximum context length is 128000 tokens"))).toBe(true);
  expect(isContextOverflow(refusal('Bad Request', '{"error":{"message":"prompt is too long: 210000 tokens"}}'))).toBe(
    true,
  );
  expect(isContextOverflow(refusal('Input is too long for requested model.'))).toBe(true);
  expect(isContextOverflow(refusal('Invalid API key'))).toBe(false);
  expect(isContextOverflow('context length')).toBe(false);
});

test('the summarised messages leave the transcript, and the checkpoint still stands for them', () => {
  const messages = conversation(4, 100);
  const checkpoint: Checkpoint = { summary: 'S', keepFrom: 'u2', tokensBefore: 1, tokensAfter: 1, at: 0 };
  const { kept, dropped } = dropCompacted(messages, checkpoint);
  expect(kept.map((message) => message.id)).toEqual(['u2', 'a2', 'u3', 'a3']);
  expect(dropped.map((message) => message.id)).toEqual(['u0', 'a0', 'u1', 'a1']);
  // Pruned already, missing, or no checkpoint: nothing to drop, and the same array back.
  expect(dropCompacted(kept, checkpoint).kept).toBe(kept);
  expect(dropCompacted(messages, { ...checkpoint, keepFrom: 'gone' }).kept).toBe(messages);
  expect(dropCompacted(messages, undefined).kept).toBe(messages);
  // The model's view of a pruned transcript is the same as of the full one.
  expect(applyCheckpoint(kept, checkpoint).map((message) => message.id)).toEqual(
    applyCheckpoint(messages, checkpoint).map((message) => message.id),
  );
});

test('compacting a pruned transcript updates the earlier summary rather than dropping it', async () => {
  const first = await compact({
    messages: conversation(10, 40_000),
    model: mockModel('## Objective\n- first').model,
    window: 128_000,
    title: 'request 0',
  });
  expect(first?.title).toBe('request 0');
  // As stored after the first compaction: the kept message comes first.
  const pruned = dropCompacted([...conversation(10, 40_000), ...conversation(12, 40_000).slice(20)], first).kept;
  expect(pruned[0].id).toBe(first!.keepFrom);
  const second = mockModel('## Objective\n- second');
  const updated = await compact({
    messages: pruned,
    previous: first,
    model: second.model,
    window: 128_000,
    title: 'request 9',
  });
  expect(second.prompts[0]).toContain('<previous-checkpoint>\\n## Objective\\n- first');
  expect(second.prompts[0]).toContain('request 9');
  // The conversation keeps its first title.
  expect(updated?.title).toBe('request 0');
});
