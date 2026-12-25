import { chatStorage, record } from './chat-storage';
import type { SteerDelivery } from '@/features/ai-assistant/steering';
import { generateUUID } from '@/utils/uuid';
import type { UIMessage } from 'ai';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * How a message written while the agent works reaches it: `steer` goes in
 * before its next step, `queue` waits for the turn to end and is then sent
 * as the next one.
 */
export type PendingMode = 'steer' | 'queue';

export interface PendingMessage {
  id: string;
  text: string;
  mode: PendingMode;
}

/** How a turn ended, kept until the chat has settled its transcript. */
export interface TurnEnd {
  /** The transcript as saved: split at the turn's notes, open calls closed. */
  messages: UIMessage[];
  /** False when it was stopped or failed. */
  clean: boolean;
}

interface ChatInboxState {
  /** Pending messages per chat session (`scope:id`), oldest first. Saved. */
  inbox: Record<string, PendingMessage[]>;
  /** The running turn's notes, by the step they went in before. In memory. */
  delivered: Record<string, SteerDelivery[]>;
  /** Turns that ended and await settling. In memory. */
  ended: Record<string, TurnEnd>;
  /** For "stop and send", until the stopped turn ends. In memory. */
  afterStop: Record<string, string>;
  /** Sessions whose conversation is being summarised. In memory. */
  compacting: Record<string, boolean>;
  /** Sessions whose next send compacts first: the last was refused for its length. In memory. */
  overflowed: Record<string, boolean>;

  add: (key: string, text: string, mode: PendingMode) => void;
  remove: (key: string, id: string) => void;
  setMode: (key: string, id: string, mode: PendingMode) => void;
  /** Before a step: hand the waiting notes over as one delivery, and remember where it went. */
  deliver: (key: string, step: number) => SteerDelivery | undefined;
  /** Forget (and return) the turn's deliveries; a new turn starts with none. */
  takeDelivered: (key: string) => SteerDelivery[];
  endTurn: (key: string, end: TurnEnd) => void;
  settle: (key: string) => void;
  stopAndSend: (key: string, text: string) => void;
  /**
   * What follows a turn. "Stop and send" sends its message after any notes
   * still waiting. After a clean end, notes that came too late for the last
   * step go out as the next turn, else the oldest queued message. After a
   * stop or an error, waiting notes go back to the field.
   */
  followUp: (key: string, clean: boolean) => { send?: string; restore?: string };
  setCompacting: (key: string, on: boolean) => void;
  setOverflowed: (key: string, on: boolean) => void;
  clear: (key: string) => void;
}

const EMPTY: PendingMessage[] = [];
const NONE: SteerDelivery[] = [];

/** The record without `key`, or with it set when there is a value. */
function put<T>(record: Record<string, T>, key: string, value: T | undefined): Record<string, T> {
  const { [key]: _, ...rest } = record;
  return value === undefined ? rest : { ...rest, [key]: value };
}

export const useChatInboxStore = create<ChatInboxState>()(
  persist(
    (set, get) => {
      const list = (key: string) => get().inbox[key] ?? EMPTY;
      const write = (key: string, items: PendingMessage[]) =>
        set((state) => ({ inbox: put(state.inbox, key, items.length ? items : undefined) }));
      /** Remove and return every pending message of a mode, oldest first. */
      const take = (key: string, mode: PendingMode) => {
        const taken = list(key).filter((item) => item.mode === mode);
        if (taken.length)
          write(
            key,
            list(key).filter((item) => item.mode !== mode),
          );
        return taken;
      };
      return {
        inbox: {},
        delivered: {},
        ended: {},
        afterStop: {},
        compacting: {},
        overflowed: {},
        add: (key, text, mode) => write(key, [...list(key), { id: generateUUID(), text, mode }]),
        remove: (key, id) =>
          write(
            key,
            list(key).filter((item) => item.id !== id),
          ),
        setMode: (key, id, mode) =>
          write(
            key,
            list(key).map((item) => (item.id === id ? { ...item, mode } : item)),
          ),
        deliver: (key, step) => {
          const notes = take(key, 'steer');
          if (!notes.length) return undefined;
          const delivery: SteerDelivery = {
            step,
            ids: notes.map((note) => note.id),
            text: notes.map((note) => note.text).join('\n\n'),
          };
          set((state) => ({ delivered: put(state.delivered, key, [...(state.delivered[key] ?? NONE), delivery]) }));
          return delivery;
        },
        takeDelivered: (key) => {
          const delivered = get().delivered[key] ?? NONE;
          if (delivered.length) set((state) => ({ delivered: put(state.delivered, key, undefined) }));
          return delivered;
        },
        endTurn: (key, end) => set((state) => ({ ended: put(state.ended, key, end) })),
        settle: (key) => set((state) => ({ ended: put(state.ended, key, undefined) })),
        stopAndSend: (key, text) => set((state) => ({ afterStop: put(state.afterStop, key, text) })),
        followUp: (key, clean) => {
          const afterStop = get().afterStop[key];
          if (afterStop !== undefined) set((state) => ({ afterStop: put(state.afterStop, key, undefined) }));
          const notes = take(key, 'steer')
            .map((note) => note.text)
            .join('\n\n');
          if (afterStop !== undefined) return { send: [notes, afterStop].filter(Boolean).join('\n\n') };
          if (!clean) return notes ? { restore: notes } : {};
          const first = list(key).find((item) => item.mode === 'queue');
          if (notes || !first) return notes ? { send: notes } : {};
          write(
            key,
            list(key).filter((item) => item.id !== first.id),
          );
          return { send: first.text };
        },
        setCompacting: (key, on) => set((state) => ({ compacting: put(state.compacting, key, on || undefined) })),
        setOverflowed: (key, on) => set((state) => ({ overflowed: put(state.overflowed, key, on || undefined) })),
        clear: (key) =>
          set((state) => ({
            inbox: put(state.inbox, key, undefined),
            delivered: put(state.delivered, key, undefined),
            ended: put(state.ended, key, undefined),
            afterStop: put(state.afterStop, key, undefined),
            compacting: put(state.compacting, key, undefined),
            overflowed: put(state.overflowed, key, undefined),
          })),
      };
    },
    {
      name: 'chat-inbox-storage',
      ...chatStorage<ChatInboxState, 'inbox'>('inbox', (value) => {
        if (
          !record(value) ||
          !Object.values(value).every(
            (items) =>
              Array.isArray(items) &&
              items.every(
                (item) =>
                  record(item) &&
                  typeof item.id === 'string' &&
                  typeof item.text === 'string' &&
                  (item.mode === 'queue' || item.mode === 'steer'),
              ),
          )
        )
          throw new Error('Invalid conversation notes');
        return value as ChatInboxState['inbox'];
      }),
      partialize: (state) => ({ inbox: state.inbox }),
    },
  ),
);

/** A session's pending messages; stable when it has none. */
export const selectPending = (key: string) => (state: ChatInboxState) => state.inbox[key] ?? EMPTY;
/** The running turn's deliveries; stable when there are none. */
export const selectDelivered = (key: string) => (state: ChatInboxState) => state.delivered[key] ?? NONE;
