import type { ModelMessage, ToolResultPart } from 'ai';

/**
 * Old tool results are what fills an agent's context: a shell's `curl`
 * listings, logs and JSON. Like Gemini CLI's output masking and opencode's
 * prune, the newest results stay whole and older ones shrink to a preview,
 * with no model call. It only ever changes what the model is sent; the
 * transcript keeps every output.
 */

/** Roughly four characters a token, as the mature agents estimate. */
export const estimateTokens = (text: string) => Math.ceil(text.length / 4);

export const PRUNE_PROTECT_TOKENS = 40_000;
/** Clearing in batches keeps the prompt's prefix (and the provider's cache) stable between them. */
export const PRUNE_MINIMUM_TOKENS = 20_000;
const PREVIEW_LINES = 10;
const CLEARED = '[… cleared from this old result to save context';

type Output = ToolResultPart['output'];

function outputText(output: Output): string | undefined {
  switch (output.type) {
    case 'text':
    case 'error-text':
      return output.value;
    case 'json':
    case 'error-json':
      return JSON.stringify(output.value);
    default:
      return undefined;
  }
}

/** The first and last lines (a shell result's first line is its exit code and directory). */
export function previewOf(text: string): string {
  const lines = text.split('\n');
  if (lines.length > PREVIEW_LINES * 2 + 1) {
    const cleared = lines.length - PREVIEW_LINES * 2;
    return [
      ...lines.slice(0, PREVIEW_LINES),
      `${CLEARED}: ${cleared} lines; run the command again if you need them …]`,
      ...lines.slice(-PREVIEW_LINES),
    ].join('\n');
  }
  // Few but long lines (minified JSON): keep the ends of the text instead.
  const keep = 600;
  if (text.length <= keep * 2) return text;
  return `${text.slice(0, keep)}\n${CLEARED}: ${text.length - keep * 2} characters; run the command again if you need them …]\n${text.slice(-keep)}`;
}

/**
 * The messages with tool outputs beyond the newest `protect` tokens replaced
 * by previews, once at least `minimum` tokens of them can go. Already
 * shortened outputs count only at their new size. Unchanged: the same array.
 */
export function pruneToolOutputs(
  messages: ModelMessage[],
  { protect = PRUNE_PROTECT_TOKENS, minimum = PRUNE_MINIMUM_TOKENS } = {},
): ModelMessage[] {
  // Every tool result, newest first, with its size.
  const results: { message: number; part: number; tokens: number; text: string }[] = [];
  for (let m = messages.length - 1; m >= 0; m--) {
    const message = messages[m];
    if (message.role !== 'tool') continue;
    for (let p = message.content.length - 1; p >= 0; p--) {
      const part = message.content[p];
      if (part.type !== 'tool-result') continue;
      const text = outputText(part.output);
      if (text !== undefined) results.push({ message: m, part: p, tokens: estimateTokens(text), text });
    }
  }
  let seen = 0;
  const prunable = results.filter((result) => {
    seen += result.tokens;
    return seen > protect && !result.text.includes(CLEARED) && estimateTokens(previewOf(result.text)) < result.tokens;
  });
  const saved = prunable.reduce((sum, result) => sum + result.tokens - estimateTokens(previewOf(result.text)), 0);
  if (saved < minimum) return messages;

  const byMessage = new Map<number, Map<number, string>>();
  for (const result of prunable) {
    const parts = byMessage.get(result.message) ?? new Map<number, string>();
    parts.set(result.part, previewOf(result.text));
    byMessage.set(result.message, parts);
  }
  return messages.map((message, m) => {
    const parts = byMessage.get(m);
    if (!parts || message.role !== 'tool') return message;
    return {
      ...message,
      content: message.content.map((part, p) => {
        const preview = parts.get(p);
        if (preview === undefined || part.type !== 'tool-result') return part;
        const failed = part.output.type === 'error-text' || part.output.type === 'error-json';
        return { ...part, output: { type: failed ? 'error-text' : 'text', value: preview } } as ToolResultPart;
      }),
    };
  });
}
