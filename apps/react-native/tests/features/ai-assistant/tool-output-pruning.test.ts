import { estimateTokens, previewOf, pruneToolOutputs } from '@/features/ai-assistant/tool-output-pruning';
import { chainSteps } from '@/features/ai-assistant/turn-steps';
import type { ModelMessage } from 'ai';

/** A shell result of `tokens` tokens: exit line, then numbered 40-character (10-token) lines. */
const shellOutput = (n: number, tokens: number) =>
  [
    'exit 0 · /home/user'.padEnd(39),
    ...Array.from({ length: tokens / 10 - 1 }, (_, i) => `call ${n} line ${String(i).padStart(4)}`.padEnd(39, '.')),
  ].join('\n');

/** `count` bash calls, oldest first, each with an output of `tokens` tokens. */
function history(count: number, tokens: number, output = (n: number) => shellOutput(n, tokens)): ModelMessage[] {
  const messages: ModelMessage[] = [{ role: 'user', content: 'set it up' }];
  for (let n = 0; n < count; n++) {
    messages.push({
      role: 'assistant',
      content: [{ type: 'tool-call', toolCallId: `c${n}`, toolName: 'bash', input: { command: `step ${n}` } }],
    });
    messages.push({
      role: 'tool',
      content: [
        { type: 'tool-result', toolCallId: `c${n}`, toolName: 'bash', output: { type: 'text', value: output(n) } },
      ],
    });
  }
  return messages;
}

const outputs = (messages: ModelMessage[]) =>
  messages.flatMap((message) =>
    message.role === 'tool'
      ? message.content.flatMap((part) =>
          part.type === 'tool-result' && 'value' in part.output ? [String(part.output.value)] : [],
        )
      : [],
  );

test('under budget, or with too little to gain, nothing changes', () => {
  const small = history(8, 5_000); // 40k in all: all protected
  expect(pruneToolOutputs(small)).toBe(small);
  const justOver = history(9, 5_000); // 5k beyond protection: below the 20k batch
  expect(pruneToolOutputs(justOver)).toBe(justOver);
});

test('the newest 40k tokens stay whole; older outputs become head-and-tail previews', () => {
  const messages = history(14, 5_000); // 70k: the oldest 6 can go (30k)
  const pruned = pruneToolOutputs(messages);
  const texts = outputs(pruned);
  expect(texts.slice(6)).toEqual(outputs(messages).slice(6));
  for (const text of texts.slice(0, 6)) {
    expect(estimateTokens(text)).toBeLessThan(300);
    expect(text.split('\n')[0].trim()).toBe('exit 0 · /home/user');
    expect(text).toMatch(/cleared from this old result to save context: \d+ lines; run the command again/);
  }
  expect(texts[0]).toContain('call 0 line  498'); // the tail survives
  // The calls themselves, and the user's message, are untouched; done twice it's stable.
  expect(pruned.filter((message) => message.role !== 'tool')).toEqual(messages.filter((m) => m.role !== 'tool'));
  expect(pruneToolOutputs(pruned)).toBe(pruned);
});

test('errors stay errors, and a long single line is cut by characters', () => {
  const json = JSON.stringify({ offers: Array.from({ length: 4000 }, (_, i) => ({ id: i, gpu: 'RTX 5090' })) });
  const messages = history(3, 0, () => json);
  (messages[2] as Extract<ModelMessage, { role: 'tool' }>).content[0] = {
    type: 'tool-result',
    toolCallId: 'c0',
    toolName: 'bash',
    output: { type: 'error-text', value: json },
  };
  const pruned = pruneToolOutputs(messages, { protect: 10_000, minimum: 1 });
  const first = (pruned[2] as Extract<ModelMessage, { role: 'tool' }>).content[0];
  expect(first.type === 'tool-result' && first.output.type).toBe('error-text');
  expect(previewOf(json)).toMatch(/^\{"offers":.*\n\[… cleared from this old result to save context: \d+ characters/s);
  expect(previewOf('short')).toBe('short');
});

test('chained steps pass messages along and leave the prompt alone when nothing changed', async () => {
  const messages = history(1, 10);
  const untouched = chainSteps(
    () => undefined,
    ({ messages: m }) => ({ messages: m }),
  );
  await expect(untouched({ stepNumber: 0, messages })).resolves.toBeUndefined();
  const note: ModelMessage = { role: 'user', content: 'and 48 GB' };
  const appended = chainSteps(
    ({ messages: m }) => ({ messages: [...m, note] }),
    ({ messages: m }) => ({ messages: m.slice(1) }),
  );
  await expect(appended({ stepNumber: 1, messages })).resolves.toEqual({ messages: [...messages.slice(1), note] });
});
