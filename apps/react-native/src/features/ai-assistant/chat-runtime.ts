import {
  deleteAttachments,
  filesForModel,
  type Attachment,
  type AttachmentHost,
} from '@/features/ai-assistant/attachments';
import {
  applyCheckpoint,
  compact,
  compactionThreshold,
  contextSize,
  DEFAULT_CONTEXT_WINDOW,
  dropCompacted,
  isContextOverflow,
  pruneBudget,
  stepContextSize,
  type Checkpoint,
} from '@/features/ai-assistant/compaction';
import { activityKey, AGENT_SCOPE, conversationTitle } from '@/features/ai-assistant/conversations';
import { closeInterruptedToolCalls } from '@/features/ai-assistant/interrupted-tool-calls';
import { createLanguageModel } from '@/features/ai-assistant/model';
import { contextWindowOf } from '@/features/ai-assistant/model-catalog';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { keyEntry, useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { savedProviderKey, useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { useChatInboxStore } from '@/features/ai-assistant/stores/chat-inbox-store';
import { useChatSessionStore, type ChatInterruption } from '@/features/ai-assistant/stores/chat-session-store';
import { createSteeringStep, splitTurn } from '@/features/ai-assistant/steering';
import { pruneToolOutputs } from '@/features/ai-assistant/tool-output-pruning';
import { currentActivity } from '@/features/ai-assistant/turn-activity';
import { providerCallErrorMessage, providerCallStatus } from '@/features/ai-assistant/provider-error';
import { chainSteps, type ChatTurnHooks } from '@/features/ai-assistant/turn-steps';
import type { AIProvider } from '@/features/ai-assistant/types';
import { showToast } from '@/utils/toast';
import { Chat } from '@ai-sdk/react';
import { DirectChatTransport, isToolUIPart, type ChatTransport, type FileUIPart, type UIMessage } from 'ai';

/**
 * A conversation's turns, run outside React: a turn keeps going when its chat
 * leaves the screen (another page, another conversation), and any number of
 * conversations can run at once. The chat view binds to a runtime with
 * `useChat({ chat: runtime.chat })`; everything a turn needs on its own lives
 * here: the transport, compaction, notes and follow-ups, the overflow retry,
 * the idle watchdog, saving the transcript and reporting what it is doing.
 */

export type ChatSession = { scope: string; id: string };

type ChatAgent = ConstructorParameters<typeof DirectChatTransport>[0]['agent'];

/**
 * The SDK's streamText default logs the entire provider error before the transport gets it.
 * ToolLoopAgent forwards stream options to streamText. Surface only the safe status below.
 */
function privateChatAgent(agent: ChatAgent): ChatAgent {
  return {
    version: agent.version,
    id: agent.id,
    tools: agent.tools,
    generate: (request) => agent.generate(request),
    stream: (request) => {
      const options = { ...request, onError: () => {} };
      return agent.stream(options);
    },
  };
}

export interface ChatHost {
  /**
   * Builds the agent (a ToolLoopAgent) for the configured provider; pass
   * `hooks.prepareStep` on to it. Typed loosely: each host's agent carries
   * its own tool types, which the transport doesn't need to know.
   */
  createAgent: (provider: AIProvider, hooks: ChatTurnHooks, session: ChatSession) => object;
  /** Lets you attach photos and files, and says how they reach the agent. */
  attachments?: AttachmentHost;
}

/**
 * Give up on a turn that stops producing anything.
 *
 * `DirectChatTransport` forwards only `messages` and `abortSignal` to the
 * agent, so the SDK's per-call `timeout` isn't reachable through this path.
 * An idle watchdog is a better fit anyway: it tolerates a legitimately long
 * answer and only fires when nothing has arrived for a while.
 */
const IDLE_TIMEOUT_MS = 90_000;

/** `/compact`, optionally with what the summary should focus on. */
export const COMPACT_COMMAND = /^\/compact(?:\s+([\s\S]*))?$/;

/** How often a running turn's activity line is recomputed from the stream. */
const ACTIVITY_THROTTLE_MS = 250;

/**
 * True when the failure is about credentials or the model id — i.e. something
 * the user fixes in settings, as opposed to a transient network or server
 * problem. Uses the SDK's typed errors; the old string matching classified
 * rate limits and 5xx as "misconfigured".
 */
export function isConfigError(error: unknown): boolean {
  const status = providerCallStatus(error);
  return status === 401 || status === 403 || status === 404;
}

const busy = (status: string) => status === 'submitted' || status === 'streaming';

export class ChatRuntime {
  readonly key: string;
  readonly chat: Chat<UIMessage>;
  host: ChatHost;
  /** The last failure was about credentials or the model (see isConfigError). */
  providerConfigError = false;

  private listeners = new Set<() => void>();
  private restoreTo?: (text: string) => void;
  private detached = false;
  private turnGeneration = 0;
  private stopReason: 'stopped' | 'timeout' = 'stopped';
  private failureStatus?: number;
  /** Set once a request refused for its length has been retried; a new message clears it. */
  private retried = false;
  private submitting = false;
  private generation = 0;
  private watchdog?: ReturnType<typeof setTimeout>;
  private since = 0;
  private views = 0;
  private unsubscribes: (() => void)[];

  constructor(
    readonly session: ChatSession,
    host: ChatHost,
  ) {
    this.key = `${session.scope}:${session.id}`;
    this.host = host;
    const saved = useChatSessionStore.getState().sessions[this.key]?.messages ?? [];
    // A transcript saved with an open call (the app closed mid-turn) is closed before anything is sent,
    // and one compacted before pruning existed loses what its checkpoint already summarises.
    const messages = this.prune(closeInterruptedToolCalls(saved as UIMessage[]));
    if (messages !== saved) this.persist(messages);
    this.chat = new Chat<UIMessage>({
      id: this.key,
      messages,
      transport: this.transport(),
      onFinish: ({ messages: finalMessages, isAbort, isError }) => {
        const revision = this.turnGeneration;
        if (!this.current(revision)) return;
        // Saved as it will be replayed: split at the notes that went in, and a
        // call cut off by a stop closed (still shimmering, and unanswerable
        // for the model, if left open).
        const inbox = useChatInboxStore.getState();
        // A turn that compacted on its way out also sheds what its checkpoint now summarises.
        const settled = this.prune(closeInterruptedToolCalls(splitTurn(finalMessages, inbox.takeDelivered(this.key))));
        const interruption: ChatInterruption | undefined = isAbort
          ? { kind: this.stopReason }
          : isError
            ? inbox.overflowed[this.key]
              ? { kind: 'overflow' }
              : { kind: 'error', status: this.failureStatus }
            : undefined;
        this.persist(settled, interruption);
        inbox.endTurn(this.key, { messages: settled, clean: !isAbort && !isError });
        // The SDK finishes its own bookkeeping after this callback; follow-ups go out after it.
        setTimeout(() => {
          if (this.current(revision)) this.afterTurn();
        }, 0);
      },
    });
    this.unsubscribes = [
      this.chat['~registerStatusCallback'](() => this.update()),
      this.chat['~registerMessagesCallback'](() => this.update(), ACTIVITY_THROTTLE_MS),
    ];
  }

  get busy() {
    return busy(this.chat.status);
  }

  /** For views: providerConfigError and similar runtime state. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** A mounted composer, which receives notes handed back after a stop. */
  attachComposer(restore: (text: string) => void) {
    this.restoreTo = restore;
    // With no view, undelivered notes remain in the inbox instead of on a soon-to-be-released instance.
    const inbox = useChatInboxStore.getState();
    if (!this.busy && !inbox.ended[this.key] && !inbox.afterStop[this.key] && !inbox.compacting[this.key]) {
      const returned = inbox.followUp(this.key, false).restore;
      if (returned) restore(returned);
    }
    return () => {
      if (this.restoreTo === restore) this.restoreTo = undefined;
    };
  }

  /** A view showing this conversation; the runtime lives while one does or a turn runs. */
  retain() {
    this.views++;
    return () => {
      this.views--;
      queueMicrotask(() => this.releaseIfIdle());
    };
  }

  /**
   * During a turn a message is a note for the agent's next step; otherwise it
   * starts one, with its files. `/compact [focus]` summarises instead, after
   * the turn if one is running.
   */
  async send(text: string, picked: Attachment[] = []): Promise<boolean> {
    const inbox = useChatInboxStore.getState();
    if (this.detached || this.submitting || (!text.trim() && !picked.length) || text.length > 20000) return false;
    if (this.busy) {
      if (picked.length) return false;
      inbox.add(this.key, text, COMPACT_COMMAND.test(text) ? 'queue' : 'steer');
      return true;
    }
    if (picked.length && !this.host.attachments) return false;
    this.submitting = true;
    const revision = this.generation;
    try {
      let files: FileUIPart[] = [];
      if (picked.length && this.host.attachments) {
        try {
          files = await this.host.attachments.save(picked);
        } catch {
          // The composer owns the draft and its inline Retry action.
          return false;
        }
      }
      if (!this.current(revision)) return false;
      this.setProviderConfigError(false);
      await this.submit(text, files);
      return true;
    } finally {
      if (this.current(revision)) this.submitting = false;
      this.releaseIfIdle();
    }
  }

  queue(text: string) {
    if (this.detached) return;
    useChatInboxStore.getState().add(this.key, text, 'queue');
  }

  stopAndSend(text: string) {
    if (this.detached) return;
    useChatInboxStore.getState().stopAndSend(this.key, text);
    this.stop();
  }

  stop = () => {
    this.stopReason = 'stopped';
    void this.chat.stop();
  };

  private expire = () => {
    if (this.detached || !this.busy) return;
    this.stopReason = 'timeout';
    void this.chat.stop();
  };

  private current(revision: number) {
    return !this.detached && this.generation === revision;
  }

  private beginTurn() {
    this.turnGeneration = this.generation;
    this.stopReason = 'stopped';
    this.failureStatus = undefined;
    this.since = Date.now();
    this.setProviderConfigError(false);
  }

  /** Continue from completed tool results, never erase an applied edit or a submitted job on retry. */
  retry = (automatic = false) => {
    if (this.busy || this.detached || this.submitting || !this.chat.messages.length) return;
    this.beginTurn();
    this.retried = automatic;
    const last = this.chat.messages.at(-1);
    if (last?.role === 'assistant' && last.parts.some(isToolUIPart)) void this.chat.sendMessage();
    else void this.chat.regenerate();
  };

  /** Summarise now (Compact, `/compact`): a checkpoint even under the threshold. */
  async compactNow(focus?: string) {
    if (this.detached || useChatInboxStore.getState().compacting[this.key]) return;
    const revision = this.generation;
    const before = useChatSessionStore.getState().sessions[this.key]?.checkpoint;
    const after = await this.ensureCheckpoint(this.chat.messages, {
      force: true,
      focus: focus?.trim() || undefined,
    });
    if (!this.current(revision)) return;
    if (after === before) return void showToast.info('Nothing older to compact yet');
    // Run between turns: the summarised messages leave the transcript now. A turn that started meanwhile drops
    // them when it ends.
    if (this.busy) return;
    const kept = this.prune(this.chat.messages);
    if (kept === this.chat.messages) return;
    this.chat.messages = kept;
    this.persist(kept);
  }

  /** The transcript without what the checkpoint summarises; their saved attachments go with them. */
  private prune(messages: UIMessage[]): UIMessage[] {
    const { kept, dropped } = dropCompacted(messages, useChatSessionStore.getState().sessions[this.key]?.checkpoint);
    if (dropped.length) deleteAttachments(dropped);
    return kept;
  }

  clear() {
    if (this.detached) return;
    this.generation++;
    this.submitting = false;
    this.stop();
    this.chat.clearError();
    deleteAttachments(this.chat.messages);
    this.setProviderConfigError(false);
    useChatSessionStore.getState().clearSession(this.session.scope, this.session.id);
    useChatInboxStore.getState().clear(this.key);
    this.chat.messages = [];
  }

  /** Stop and forget it (its conversation was deleted). */
  dispose() {
    if (this.detached) return;
    this.generation++;
    this.stop();
    useChatInboxStore.getState().clear(this.key);
    this.detach();
  }

  /** Start a turn with this message (and its files), or run it if it is `/compact`; then whatever was queued behind it. */
  private async submit(first: string, files: FileUIPart[] = []) {
    const revision = this.generation;
    let text: string | undefined = first;
    while (text !== undefined) {
      const command = files.length ? null : COMPACT_COMMAND.exec(text.trim());
      if (!command) {
        this.retried = false;
        useChatInboxStore.getState().takeDelivered(this.key);
        this.beginTurn();
        return void this.chat.sendMessage(files.length ? { text, files } : { text });
      }
      await this.compactNow(command[1]);
      if (!this.current(revision)) return;
      text = useChatInboxStore.getState().followUp(this.key, true).send;
    }
  }

  /** Once a turn has ended: settle the transcript, then send (or hand back) what was waiting. */
  private afterTurn() {
    if (this.busy) return;
    const inbox = useChatInboxStore.getState();
    const turnEnd = inbox.ended[this.key];
    if (turnEnd) {
      inbox.settle(this.key);
      if (turnEnd.messages !== this.chat.messages) this.chat.messages = turnEnd.messages;
      if (turnEnd.clean || this.restoreTo || inbox.afterStop[this.key] !== undefined) {
        const { send, restore } = inbox.followUp(this.key, turnEnd.clean);
        if (restore) this.restoreTo?.(restore);
        if (send) return void this.submit(send);
      }
    }
    // A request refused for its length is compacted (the transport sees the flag) and tried once more.
    if (this.chat.status === 'error' && inbox.overflowed[this.key] && !this.retried) {
      return this.retry(true);
    }
    this.releaseIfIdle();
  }

  private releaseIfIdle() {
    const inbox = useChatInboxStore.getState();
    if (
      this.detached ||
      this.views > 0 ||
      this.submitting ||
      this.busy ||
      inbox.compacting[this.key] ||
      inbox.ended[this.key]
    )
      return;
    this.detach();
  }

  private detach() {
    if (this.detached) return;
    this.detached = true;
    this.clearWatchdog();
    this.unsubscribes.forEach((unsubscribe) => unsubscribe());
    this.unsubscribes = [];
    if (runtimes.get(this.key) === this) {
      this.report(null);
      runtimes.delete(this.key);
    }
  }

  /** On every status change and streamed batch: the watchdog and the activity line. */
  private update() {
    if (this.detached) return;
    const messages = this.chat.messages;
    const running = this.busy;
    const compacting = !!useChatInboxStore.getState().compacting[this.key];
    // A tool call in flight is busy, not quiet: a shell command waiting on a
    // launch or an SSH session keeps its own timeout. Nor is a summary being
    // written before the request goes out. Otherwise any new chunk resets it,
    // so a long but healthy response is never cut off.
    const last = messages[messages.length - 1];
    const toolRunning =
      last?.role === 'assistant' && last.parts.some((part) => isToolUIPart(part) && part.state === 'input-available');
    this.clearWatchdog();
    if (running && !toolRunning && !compacting) this.watchdog = setTimeout(this.expire, IDLE_TIMEOUT_MS);
    const line = currentActivity({ messages, busy: running, compacting });
    this.report(
      line
        ? {
            line,
            title:
              useChatSessionStore.getState().sessions[this.key]?.checkpoint?.title ??
              conversationTitle(messages.filter((message) => message.role === 'user').slice(0, 1)) ??
              'New conversation',
          }
        : null,
    );
  }

  private clearWatchdog() {
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = undefined;
  }

  /** The history sheet and the live bar show a conversation while it runs. */
  private report(activity: { line: string; title: string } | null) {
    const key = activityKey(this.session.scope, this.session.id);
    const store = useAgentActivityStore.getState();
    const previous = store.runs[key];
    if (!activity) return previous && store.report(key, null);
    if (previous?.line === activity.line && previous.title === activity.title) return;
    store.report(key, {
      ...(this.session.scope === AGENT_SCOPE ? {} : { scope: this.session.scope }),
      conversationId: this.session.id,
      title: activity.title,
      line: activity.line,
      since: this.since || Date.now(),
      stop: this.stop,
    });
  }

  private setProviderConfigError(on: boolean) {
    if (this.providerConfigError === on) return;
    this.providerConfigError = on;
    this.listeners.forEach((listener) => listener());
  }

  private persist(messages: UIMessage[], interruption?: ChatInterruption) {
    useChatSessionStore.getState().setMessages(this.session.scope, this.session.id, messages, interruption);
  }

  /** Before every step: the waiting notes go in, then old tool outputs shrink. */
  private hooks(window: number): ChatTurnHooks {
    const revision = this.generation;
    // Mid-turn the context is held down by clearing them harder, not
    // summarised: a summary needs whole messages to keep, which turns have.
    const budget = pruneBudget(window);
    const threshold = compactionThreshold(window);
    return {
      prepareStep: chainSteps(
        createSteeringStep((step) =>
          this.current(revision) ? useChatInboxStore.getState().deliver(this.key, step) : undefined,
        ),
        ({ messages, steps }) => {
          const tight = stepContextSize(messages, steps) > threshold;
          const pruned = pruneToolOutputs(
            messages,
            tight ? { protect: Math.round(window * 0.05), minimum: 0 } : budget,
          );
          return pruned === messages ? undefined : { messages: pruned };
        },
      ),
    };
  }

  /**
   * Fold older messages into the session's checkpoint when the next request
   * would come near the window (or when asked, or after a refusal for
   * length), and return the checkpoint the request should use. A failed
   * summary leaves the old checkpoint: pruning still applies.
   */
  private async ensureCheckpoint(
    messages: UIMessage[],
    { force = false, focus, abortSignal }: { force?: boolean; focus?: string; abortSignal?: AbortSignal } = {},
  ): Promise<Checkpoint | undefined> {
    const revision = this.generation;
    const { provider } = useAIAssistantStore.getState();
    const window = (provider && contextWindowOf(provider)) || DEFAULT_CONTEXT_WINDOW;
    const previous = useChatSessionStore.getState().sessions[this.key]?.checkpoint;
    const inbox = useChatInboxStore.getState();
    const overflowed = !!inbox.overflowed[this.key];
    const size = contextSize(applyCheckpoint(messages, previous));
    if (!provider || (!force && !overflowed && size <= compactionThreshold(window))) return previous;
    inbox.setOverflowed(this.key, false);
    inbox.setCompacting(this.key, true);
    this.update();
    try {
      const next = await compact({
        messages,
        previous,
        model: createLanguageModel(provider),
        window,
        focus,
        abortSignal,
        title: conversationTitle(messages),
      });
      if (!next || !this.current(revision)) return previous;
      useChatSessionStore.getState().setCheckpoint(this.session.scope, this.session.id, next);
      return next;
    } catch (error) {
      if (abortSignal?.aborted) throw error;
      if (this.current(revision)) console.warn('[agent-chat] compaction failed');
      return previous;
    } finally {
      if (this.current(revision)) {
        inbox.setCompacting(this.key, false);
        this.update();
        this.releaseIfIdle();
      }
    }
  }

  /** The agent for the provider configured when each request goes out. */
  private transport(): ChatTransport<UIMessage> {
    return {
      // Whatever reaches the model has no open calls, even a send that beats
      // the repair at start-up. A long conversation goes out as its checkpoint
      // and recent messages; attachments as the model reads them (see filesForModel).
      sendMessages: async (options) => {
        const { provider } = useAIAssistantStore.getState();
        if (!provider) throw new Error('Choose a provider and model in Settings.');
        const revision = this.generation;
        const keyId = savedProviderKey(provider);
        const entry = keyId && keyEntry(keyId);
        const window = contextWindowOf(provider) || DEFAULT_CONTEXT_WINDOW;
        const direct = new DirectChatTransport({
          agent: privateChatAgent(this.host.createAgent(provider, this.hooks(window), this.session) as ChatAgent),
          // Each step's reported context, which decides when to compact.
          messageMetadata: ({ part }) =>
            part.type === 'finish-step' && part.usage.inputTokens
              ? { contextTokens: part.usage.inputTokens + (part.usage.outputTokens ?? 0) }
              : undefined,
          // The local transport serializes errors before the chat receives
          // them. Classify the original error here and expose useful copy
          // without echoing provider responses or request credentials.
          onError: (cause) => {
            if (!this.current(revision)) return 'Stopped.';
            const status = providerCallStatus(cause);
            this.failureStatus = status;
            if ((status === 401 || status === 403) && keyId && entry && entry === keyEntry(keyId)) {
              useKeyIndexStore.getState().markRejected(keyId, providerCallErrorMessage(cause));
            }
            this.setProviderConfigError(isConfigError(cause));
            if (isContextOverflow(cause)) {
              useChatInboxStore.getState().setOverflowed(this.key, true);
              return 'The conversation is too long for this model. Compacting it, then trying again.';
            }
            return providerCallErrorMessage(cause) ?? 'Could not complete the response. Try again.';
          },
        }) as unknown as ChatTransport<UIMessage>; // the agent's tool types stop at this boundary, as in the store
        const messages = closeInterruptedToolCalls(options.messages);
        const current = await this.ensureCheckpoint(messages, { abortSignal: options.abortSignal });
        const outgoing = await filesForModel(applyCheckpoint(messages, current), this.host.attachments?.note);
        if (!this.current(revision) || options.abortSignal?.aborted) throw new Error('Stopped.');
        return direct.sendMessages({ ...options, messages: outgoing });
      },
      reconnectToStream: async () => null,
    };
  }
}

const runtimes = new Map<string, ChatRuntime>();

/** The conversation's runtime, created on first use; the host is refreshed on every call. */
export function chatRuntime(session: ChatSession, host: ChatHost): ChatRuntime {
  const key = `${session.scope}:${session.id}`;
  let runtime = runtimes.get(key);
  if (!runtime) {
    runtime = new ChatRuntime(session, host);
    runtimes.set(key, runtime);
  }
  runtime.host = host;
  return runtime;
}

/** Stop a conversation's turn, if one runs, and forget its runtime. */
export function disposeChatRuntime(session: ChatSession) {
  runtimes.get(`${session.scope}:${session.id}`)?.dispose();
}
