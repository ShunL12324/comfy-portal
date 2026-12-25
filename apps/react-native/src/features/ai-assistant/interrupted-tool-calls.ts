import { isToolUIPart, type UIMessage } from 'ai';

export const INTERRUPTED_TOOL_CALL =
  'Interrupted by the user before it finished; the command may have partly run. Check its effects before retrying.';

const isOpen = (part: UIMessage['parts'][number]) =>
  isToolUIPart(part) && (part.state === 'input-streaming' || part.state === 'input-available');

/**
 * Stopping a turn mid-call leaves a tool call without a result, and the
 * model then rejects the whole history (AI_MissingToolResultsError) on every
 * later message. A call whose input was complete becomes an error the model
 * can read; one still being written is dropped. Untouched messages, and the
 * array itself when nothing is open, keep their identity.
 */
export function closeInterruptedToolCalls<M extends UIMessage>(messages: M[]): M[] {
  if (!messages.some((message) => message.role === 'assistant' && message.parts.some(isOpen))) return messages;
  return messages.map((message) =>
    message.role !== 'assistant' || !message.parts.some(isOpen)
      ? message
      : {
          ...message,
          parts: message.parts.flatMap((part) => {
            if (!isOpen(part)) return [part];
            if (part.state === 'input-streaming') return [];
            return [{ ...part, state: 'output-error', errorText: INTERRUPTED_TOOL_CALL }];
          }),
        },
  );
}
