import { closeInterruptedToolCalls, INTERRUPTED_TOOL_CALL } from '@/features/ai-assistant/interrupted-tool-calls';
import { convertToModelMessages, type UIMessage } from 'ai';

const user = (text: string): UIMessage => ({ id: `u-${text}`, role: 'user', parts: [{ type: 'text', text }] });
const assistant = (parts: unknown[]): UIMessage => ({ id: 'a', role: 'assistant', parts: parts as UIMessage['parts'] });
const call = (state: string, extra: Record<string, unknown> = {}) => ({
  type: 'dynamic-tool',
  toolName: 'bash',
  toolCallId: `call-${state}`,
  state,
  input: state === 'input-streaming' ? undefined : { command: 'sleep 60', short_description: 'Waiting' },
  ...extra,
});

test('nothing open: the same array comes back', () => {
  const messages = [user('hi'), assistant([call('output-available', { output: 'done' })])];
  expect(closeInterruptedToolCalls(messages)).toBe(messages);
});

test('a running call becomes an error, a half-written one is dropped, others keep their identity', () => {
  const first = user('launch it');
  const done = call('output-available', { output: 'exit 0' });
  const messages = [
    first,
    assistant([{ type: 'step-start' }, done, call('input-available'), call('input-streaming')]),
    user('stop, use RunPod'),
  ];
  const closed = closeInterruptedToolCalls(messages);
  expect(closed[0]).toBe(first);
  expect(closed[2]).toBe(messages[2]);
  expect(closed[1].parts).toEqual([
    { type: 'step-start' },
    done,
    expect.objectContaining({
      toolCallId: 'call-input-available',
      state: 'output-error',
      errorText: INTERRUPTED_TOOL_CALL,
    }),
  ]);
});

test('the closed history converts with a result for every call', async () => {
  const closed = closeInterruptedToolCalls([user('go'), assistant([call('input-available')]), user('next')]);
  const model = await convertToModelMessages(closed);
  const calls = model.flatMap((message) =>
    Array.isArray(message.content) ? message.content.filter((part) => part.type === 'tool-call') : [],
  );
  const results = model.flatMap((message) =>
    message.role === 'tool' ? message.content.filter((part) => part.type === 'tool-result') : [],
  );
  expect(calls.map((part) => part.toolCallId)).toEqual(['call-input-available']);
  expect(results.map((part) => part.toolCallId)).toEqual(['call-input-available']);
});
