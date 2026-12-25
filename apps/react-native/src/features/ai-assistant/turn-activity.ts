import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from 'ai';

type ToolPart = ToolUIPart | DynamicToolUIPart;

export const toolName = (part: ToolPart) => (part.type === 'dynamic-tool' ? part.toolName : getToolName(part));

export const isBashPart = (part: UIMessage['parts'][number]): part is ToolPart =>
  isToolUIPart(part) && toolName(part) === 'bash';

/** A shell call's command and the one line it is shown as: its short description, else its first line. */
export function describeBash(part: ToolPart) {
  const input = part.input as { command?: unknown; short_description?: unknown } | undefined;
  const command = typeof input?.command === 'string' ? input.command : '';
  const summary =
    typeof input?.short_description === 'string' && input.short_description.trim()
      ? input.short_description.trim()
      : command
        ? `$ ${command.split('\n')[0]}`
        : 'Running a command';
  return { command, summary };
}

/**
 * What a running turn is doing, in one line for screens away from the
 * conversation: the command it runs, or that it is thinking or writing.
 * Null when no turn is running.
 */
export function currentActivity({
  messages,
  busy,
  compacting = false,
}: {
  messages: UIMessage[];
  busy: boolean;
  compacting?: boolean;
}): string | null {
  if (!busy) return null;
  if (compacting) return 'Compacting context…';
  const last = messages[messages.length - 1];
  if (last?.role === 'assistant') {
    for (let index = last.parts.length - 1; index >= 0; index--) {
      const part = last.parts[index];
      if (isToolUIPart(part)) return isBashPart(part) ? describeBash(part).summary : `Running ${toolName(part)}`;
      if (part.type === 'text' && part.text.trim()) return 'Writing…';
    }
  }
  return 'Thinking…';
}
