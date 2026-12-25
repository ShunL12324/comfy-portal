import type { Checkpoint } from '@/features/ai-assistant/compaction';
import { chatStorage, record } from './chat-storage';
import type { UIMessage } from 'ai';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Presentation only. Never sent to the model, and never contains the provider's raw response. */
export type ChatInterruption = { kind: 'stopped' | 'timeout' | 'overflow' } | { kind: 'error'; status?: number };

export interface ChatSessionData {
  interruption?: ChatInterruption;
  /**
   * AI SDK UI messages, the single source of truth for a transcript.
   *
   * Previously this was split into a UI list and a parallel LLM history list,
   * which drifted apart whenever a turn errored (the user message landed in one
   * but not the other).
   */
  messages: UIMessage[];
  lastUpdated: number;
  /** Where the model's view of a compacted conversation starts (see compaction.ts). */
  checkpoint?: Checkpoint;
}

type SessionKey = string; // "serverId:workflowId"

const buildKey = (serverId: string, workflowId: string): SessionKey => `${serverId}:${workflowId}`;

interface ChatSessionState {
  sessions: Record<SessionKey, ChatSessionData>;

  /** Replace a session's transcript (called as the agent streams). */
  setMessages: (serverId: string, workflowId: string, messages: UIMessage[], interruption?: ChatInterruption) => void;

  /** Set or drop a session's checkpoint. The chat runtime then drops what it summarises from the transcript. */
  setCheckpoint: (serverId: string, workflowId: string, checkpoint: Checkpoint | undefined) => void;

  /** Remove a single session */
  clearSession: (serverId: string, workflowId: string) => void;
}

function readSessions(value: unknown, version: number): ChatSessionState['sessions'] {
  if (!record(value)) throw new Error('Invalid conversations');
  return Object.fromEntries(
    Object.entries(value).map(([key, session]) => {
      if (!record(session) || !Array.isArray(session.messages)) throw new Error('Invalid conversation');
      const messages: UIMessage[] = session.messages.map((message) => {
        if (
          !record(message) ||
          typeof message.id !== 'string' ||
          !(message.role === 'assistant' || message.role === 'user' || message.role === 'system')
        )
          throw new Error('Invalid message');
        if (
          Array.isArray(message.parts) &&
          message.parts.every(
            (part) =>
              record(part) && typeof part.type === 'string' && (part.type !== 'text' || typeof part.text === 'string'),
          )
        )
          return message as unknown as UIMessage;
        // Before UIMessage, only the displayed text and source IDs can be recovered.
        // Do not import the second model history or turn old change suggestions into actions.
        if (version === 0 && typeof message.content === 'string' && message.role !== 'system') {
          const text = message.isConfigError ? 'Check your AI settings.' : message.content;
          return { id: message.id, role: message.role, parts: [{ type: 'text', text }] };
        }
        throw new Error('Invalid conversation message');
      });
      const lastUpdated = typeof session.lastUpdated === 'number' ? session.lastUpdated : 0;
      return [key, version === 0 ? { messages, lastUpdated } : { ...session, messages, lastUpdated }];
    }),
  );
}

export const useChatSessionStore = create<ChatSessionState>()(
  persist(
    (set) => ({
      sessions: {},

      setMessages: (serverId, workflowId, messages, interruption) => {
        const key = buildKey(serverId, workflowId);
        set((state) => ({
          sessions: {
            ...state.sessions,
            [key]: { ...state.sessions[key], messages, interruption, lastUpdated: Date.now() },
          },
        }));
      },

      setCheckpoint: (serverId, workflowId, checkpoint) => {
        const key = buildKey(serverId, workflowId);
        set((state) => ({
          sessions: {
            ...state.sessions,
            [key]: {
              ...state.sessions[key],
              messages: state.sessions[key]?.messages ?? [],
              checkpoint,
              lastUpdated: Date.now(),
            },
          },
        }));
      },

      clearSession: (serverId, workflowId) => {
        const key = buildKey(serverId, workflowId);
        set((state) => {
          const { [key]: _, ...rest } = state.sessions;
          return { sessions: rest };
        });
      },
    }),
    {
      name: 'chat-sessions-storage',
      ...chatStorage<ChatSessionState, 'sessions'>('sessions', readSessions, 1),
      partialize: ({ sessions }) => ({ sessions }),
    },
  ),
);
