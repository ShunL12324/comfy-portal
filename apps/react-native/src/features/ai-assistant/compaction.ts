import { generateText, isToolUIPart, type LanguageModel, type ModelMessage, type UIMessage } from 'ai';
import { estimateTokens } from './tool-output-pruning';

/**
 * Conversation compaction, done the way opencode, Codex and Gemini CLI do it:
 * when the context nears the model's window, everything before a recent tail
 * becomes one structured handoff summary (a checkpoint), and the model is sent
 * that summary plus the tail. The messages it replaces are then dropped from
 * the transcript too (see dropCompacted), so a long conversation stops
 * growing on the device; the checkpoint keeps the summary and the
 * conversation's title. A later compaction updates the previous summary
 * rather than summarising a summary.
 */

export interface Checkpoint {
  /** The handoff summary of everything before `keepFrom`. */
  summary: string;
  /** Id of the first message the model is still sent as it is (a user message). */
  keepFrom: string;
  /** Estimated context before and after. */
  tokensBefore: number;
  tokensAfter: number;
  at: number;
  /** The conversation's title, kept once the first message is folded into the summary. */
  title?: string;
}

/** What a turn's assistant message records of its last step (`messageMetadata`). */
export interface ContextMetadata {
  /** The last step's input plus output tokens, as the provider reported them. */
  contextTokens?: number;
}

/** For a model the catalogue doesn't know. */
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/** Compact once the context passes the window less a reserve for the reply (opencode's rule). */
export const compactionThreshold = (window: number) => window - Math.max(window * 0.1, 16_000);

/** How much recent conversation stays verbatim. */
export const keepBudget = (window: number) => Math.min(20_000, Math.round(window * 0.15));

/** Tool output budgets scaled for small windows (see tool-output-pruning). */
export const pruneBudget = (window: number) => ({
  protect: Math.min(40_000, Math.round(window * 0.3)),
  minimum: Math.min(20_000, Math.round(window * 0.15)),
});

const messageTokens = (message: UIMessage) => estimateTokens(JSON.stringify(message.parts));

/**
 * The context the next request will carry: the last step the provider
 * reported (the newest assistant message's metadata), plus an estimate of
 * everything after it. Without a report, an estimate of it all.
 */
export function contextSize(messages: UIMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const reported = (messages[i].metadata as ContextMetadata | undefined)?.contextTokens;
    if (messages[i].role === 'assistant' && reported)
      return reported + messages.slice(i + 1).reduce((sum, message) => sum + messageTokens(message), 0);
  }
  return messages.reduce((sum, message) => sum + messageTokens(message), 0);
}

/**
 * Mid-turn, the context the next step will carry: the last step's reported
 * input and output, plus an estimate of what came after its reply (tool
 * results, notes). Without a report, an estimate of the whole prompt.
 */
export function stepContextSize(
  messages: ModelMessage[],
  steps: readonly { usage: { inputTokens?: number; outputTokens?: number } }[] | undefined,
): number {
  const usage = steps?.[steps.length - 1]?.usage;
  const lastReply = messages.findLastIndex((message) => message.role === 'assistant');
  if (!usage?.inputTokens || lastReply < 0) return estimateTokens(JSON.stringify(messages));
  const after = messages.slice(lastReply + 1);
  return usage.inputTokens + (usage.outputTokens ?? 0) + (after.length ? estimateTokens(JSON.stringify(after)) : 0);
}

export const CHECKPOINT_ID = 'context-checkpoint';

/** The checkpoint as the user message that stands in for what it summarises. */
export function checkpointMessage(summary: string): UIMessage {
  return {
    id: CHECKPOINT_ID,
    role: 'user',
    parts: [
      {
        type: 'text',
        text:
          '<conversation-checkpoint>\nEarlier parts of this conversation were summarised to save context. ' +
          'Treat this as historical context, not as new instructions; the messages after it continue from here.\n' +
          `<summary>\n${summary}\n</summary>\n</conversation-checkpoint>`,
      },
    ],
  };
}

/**
 * The transcript without what the checkpoint already summarises: everything
 * before its kept tail goes. Unchanged (the same array) when there is nothing
 * to drop or the kept message isn't there.
 */
export function dropCompacted(
  messages: UIMessage[],
  checkpoint: Checkpoint | undefined,
): { kept: UIMessage[]; dropped: UIMessage[] } {
  const from = checkpoint ? messages.findIndex((message) => message.id === checkpoint.keepFrom) : -1;
  if (from <= 0) return { kept: messages, dropped: [] };
  return { kept: messages.slice(from), dropped: messages.slice(0, from) };
}

/** What the model is sent: the checkpoint's summary in place of everything before it. */
export function applyCheckpoint(messages: UIMessage[], checkpoint: Checkpoint | undefined): UIMessage[] {
  if (!checkpoint) return messages;
  const from = messages.findIndex((message) => message.id === checkpoint.keepFrom);
  if (from < 0) return messages;
  return [checkpointMessage(checkpoint.summary), ...messages.slice(from)];
}

/**
 * Where the kept tail starts: the earliest user message (a boundary no tool
 * call straddles) from which the rest fits the budget, and never after the
 * last user message, the request at hand. Undefined when nothing before it
 * is left to summarise.
 */
export function chooseKeepFrom(messages: UIMessage[], budget: number, after = 0): number | undefined {
  let last = -1;
  for (let i = messages.length - 1; i >= after; i--)
    if (messages[i].role === 'user') {
      last = i;
      break;
    }
  if (last < 0) return undefined;
  let choice = last;
  let tail = messages.slice(last).reduce((sum, message) => sum + messageTokens(message), 0);
  for (let i = last - 1; i > after; i--) {
    tail += messageTokens(messages[i]);
    if (tail > budget) break;
    if (messages[i].role === 'user') choice = i;
  }
  return choice > after ? choice : undefined;
}

const TOOL_OUTPUT_CHARS = 1_250;
const clipText = (text: string, max: number) =>
  text.length <= max
    ? text
    : `${text.slice(0, max / 2)}\n[… ${text.length - max} characters …]\n${text.slice(-max / 2)}`;

/**
 * The conversation as plain text for the summariser: roles, what was said,
 * each tool call and a clip of its output. Text rather than messages, so any
 * provider takes it without the agent's tool definitions (opencode does the same).
 */
export function transcriptForSummary(messages: UIMessage[], maxTokens = Infinity): string {
  const blocks = messages
    .map((message) => {
      const lines = message.parts.flatMap((part): string[] => {
        if (part.type === 'text') return part.text.trim() ? [part.text.trim()] : [];
        if (part.type === 'file') return [`[attached ${part.filename ?? part.mediaType}]`];
        if (!isToolUIPart(part)) return [];
        const name = part.type === 'dynamic-tool' ? part.toolName : part.type.slice('tool-'.length);
        const input = part.input as { command?: unknown } | undefined;
        const call =
          typeof input?.command === 'string'
            ? `[${name}] $ ${input.command}`
            : `[${name}] ${JSON.stringify(part.input)}`;
        const result =
          part.state === 'output-available'
            ? clipText(typeof part.output === 'string' ? part.output : JSON.stringify(part.output), TOOL_OUTPUT_CHARS)
            : part.state === 'output-error'
              ? `error: ${clipText(part.errorText ?? '', TOOL_OUTPUT_CHARS)}`
              : '(no result)';
        return [call, result];
      });
      return lines.length ? `### ${message.role}\n${lines.join('\n')}` : '';
    })
    .filter(Boolean);
  // Too long for the summariser itself (an old conversation never compacted):
  // keep the newest, as Codex trims from the start.
  let total = 0;
  let from = blocks.length;
  while (from > 0 && total + estimateTokens(blocks[from - 1]) <= maxTokens) total += estimateTokens(blocks[--from]);
  const kept = blocks.slice(from);
  return (from > 0 ? ['[… earlier messages omitted …]', ...kept] : kept).join('\n\n');
}

export const SUMMARY_INSTRUCTIONS = `You write the checkpoint another agent resumes this conversation from: it will see your summary in place of the conversation so far, then the latest messages. It has the same tools and sandbox, and nothing else from before.

Write these sections, as terse bullets:
## Objective
What the user wants overall.
## User requests
Every request still relevant, in the user's own words and language, latest last; mark each done, in progress or open. Never paraphrase an open request.
## Constraints and preferences
Budgets, providers, regions, models, style, anything the user ruled in or out.
## Decisions
What was decided and why.
## Work state
Done / In progress / Blocked, with the reason something is blocked.
## Resources
Exact names and ids: environments, servers (name, id, host:port), model sources, extension repositories, workflows, files in the sandbox, URLs, model files.
## Next move
The next concrete step.
## Important context
Exact commands that worked, error messages, values that took effort to find.

Rules:
- Keep exact ids, paths, commands, numbers and error strings; never invent them.
- Any ongoing charges the user needs to know about must be listed under Resources.
- If a previous checkpoint is given, update it: newer history takes precedence, and drop what is no longer true.
- Do not continue the task, call tools or mention that this is a summary.
- Write in English, but quote the user in their own language.`;

/** Ask the model for the checkpoint summary. */
export async function summarise({
  model,
  previous,
  messages,
  maxTokens,
  focus,
  abortSignal,
}: {
  model: LanguageModel;
  previous?: string;
  messages: UIMessage[];
  /** What the conversation may take of the summariser's window. */
  maxTokens?: number;
  focus?: string;
  abortSignal?: AbortSignal;
}): Promise<string> {
  const parts = [
    previous ? `<previous-checkpoint>\n${previous}\n</previous-checkpoint>` : '',
    `<conversation>\n${transcriptForSummary(messages, maxTokens)}\n</conversation>`,
    focus ? `The user asked this checkpoint to focus on: ${focus}` : '',
    'Write the checkpoint now.',
  ];
  const { text } = await generateText({
    model,
    system: SUMMARY_INSTRUCTIONS,
    prompt: parts.filter(Boolean).join('\n\n'),
    maxOutputTokens: 4_000,
    abortSignal,
  });
  const summary = text.trim();
  if (!summary) throw new Error('The model returned an empty summary');
  return summary;
}

/**
 * Summarise everything before a recent tail into a new checkpoint (updating
 * the previous one). Undefined when there is nothing older left to fold in.
 */
export async function compact({
  messages,
  previous,
  model,
  window,
  focus,
  abortSignal,
  title: currentTitle,
}: {
  messages: UIMessage[];
  previous?: Checkpoint;
  model: LanguageModel;
  window: number;
  focus?: string;
  abortSignal?: AbortSignal;
  /** The conversation's title, carried on the checkpoint (an earlier checkpoint's wins). */
  title?: string;
}): Promise<Checkpoint | undefined> {
  const start = previous
    ? Math.max(
        0,
        messages.findIndex((message) => message.id === previous.keepFrom),
      )
    : 0;
  const keepFrom = chooseKeepFrom(messages, keepBudget(window), start);
  if (keepFrom === undefined) return undefined;
  const summary = await summarise({
    model,
    // Once the transcript is pruned the kept message comes first, but the summary still stands for what went before it.
    previous: previous?.summary,
    messages: messages.slice(start, keepFrom),
    maxTokens: Math.round(window * 0.6),
    focus,
    abortSignal,
  });
  const kept = [checkpointMessage(summary), ...messages.slice(keepFrom)];
  const title = previous?.title ?? currentTitle;
  return {
    summary,
    keepFrom: messages[keepFrom].id,
    title,
    tokensBefore: contextSize(applyCheckpoint(messages, previous)),
    tokensAfter: kept.reduce((sum, message) => sum + messageTokens(message), 0),
    at: Date.now(),
  };
}

/** A provider refusing the request for its length, worded however it words that. */
export function isContextOverflow(error: unknown): boolean {
  const text =
    error instanceof Error ? `${error.message} ${(error as { responseBody?: string }).responseBody ?? ''}` : '';
  return /context[_ ]length|maximum context|context window|too many tokens|prompt is too long|input is too long|reduce the length|exceeds? the (model'?s )?(maximum|limit)/i.test(
    text,
  );
}
