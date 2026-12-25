import { conversationOrigin } from '@/features/ai-assistant/agent-context';
import type { AgentActivity } from '@/features/ai-assistant/stores/agent-activity-store';
import type { ChatSessionData } from '@/features/ai-assistant/stores/chat-session-store';
import type { UIMessage } from 'ai';

/** The Agent screen's conversations are chat sessions under this scope; a conversation's id is its session id. */
export const AGENT_SCOPE = 'agent';

export function activityKey(scope: string, id: string) {
  return scope === AGENT_SCOPE ? id : JSON.stringify([scope, id]);
}

export function hasActiveTurn(runs: Record<string, AgentActivity>, scope: string, id: string) {
  return Object.hasOwn(runs, activityKey(scope, id));
}

/** The one conversation the Agent tab had before there were several. */
export const FIRST_CONVERSATION_ID = 'main';

export interface ConversationSummary {
  id: string;
  title: string;
  /** When its transcript or checkpoint was last saved (ms). */
  updatedAt: number;
}

export interface ConversationGroup {
  label: 'Today' | 'Yesterday' | 'Previous 7 days' | 'Earlier';
  conversations: ConversationSummary[];
}

const TITLE_LENGTH = 120;

/**
 * A conversation is named by the first thing you asked: the first line of its
 * first message, or the name of what it attached when it has no text.
 */
export function conversationTitle(messages: UIMessage[]): string | undefined {
  for (const message of messages) {
    if (message.role !== 'user') continue;
    let attached: string | undefined;
    for (const part of message.parts) {
      if (part.type === 'file') attached ??= part.filename;
      if (part.type !== 'text') continue;
      const line = part.text
        .split('\n')
        .map((text) => text.replace(/\s+/g, ' ').trim())
        .find(Boolean);
      if (line) return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : line;
    }
    if (attached) return attached;
  }
  return undefined;
}

/** Saved conversations in a scope, most recently updated first. Empty sessions are not conversations yet. */
export function listConversations(
  sessions: Record<string, ChatSessionData>,
  scope: string = AGENT_SCOPE,
): ConversationSummary[] {
  const prefix = `${scope}:`;
  return Object.entries(sessions)
    .filter(([key, session]) => key.startsWith(prefix) && session.messages.length > 0)
    .map(([key, session]) => ({
      id: key.slice(prefix.length),
      // A compacted conversation keeps the title its first message gave it.
      title: session.checkpoint?.title ?? conversationTitle(session.messages) ?? 'Untitled conversation',
      updatedAt: session.lastUpdated ?? 0,
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Case-insensitive match on the title; an empty query keeps everything. */
export function filterConversations(conversations: ConversationSummary[], query: string): ConversationSummary[] {
  const needle = query.trim().toLowerCase();
  return needle ? conversations.filter((item) => item.title.toLowerCase().includes(needle)) : conversations;
}

/** Group a newest-first list by local calendar day, keeping its order. Empty groups are left out. */
export function groupConversations(
  conversations: ConversationSummary[],
  now: number = Date.now(),
): ConversationGroup[] {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const today = midnight.getTime();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  const weekAgo = new Date(today);
  weekAgo.setDate(weekAgo.getDate() - 7);
  const label = (time: number): ConversationGroup['label'] =>
    time >= today
      ? 'Today'
      : time >= yesterday.getTime()
        ? 'Yesterday'
        : time >= weekAgo.getTime()
          ? 'Previous 7 days'
          : 'Earlier';
  const groups: ConversationGroup[] = [];
  for (const conversation of conversations) {
    const name = label(conversation.updatedAt);
    const last = groups[groups.length - 1];
    if (last?.label === name) last.conversations.push(conversation);
    else groups.push({ label: name, conversations: [conversation] });
  }
  return groups;
}

/** A first question can still be streaming before there is a saved transcript. */
export function availableConversations(
  sessions: Record<string, ChatSessionData>,
  runs: Record<string, AgentActivity>,
  origin?: string,
  scope: string = AGENT_SCOPE,
) {
  const saved = listConversations(sessions, scope);
  const byId = new Map(saved.map((item) => [item.id, item]));
  for (const run of Object.values(runs)) {
    if ((run.scope ?? AGENT_SCOPE) !== scope) continue;
    const id = run.conversationId;
    const previous = byId.get(id);
    byId.set(id, { id, title: previous?.title ?? run.title, updatedAt: Math.max(run.since, previous?.updatedAt ?? 0) });
  }
  return [...byId.values()]
    .filter((item) => !origin || conversationOrigin(item.id) === origin)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
