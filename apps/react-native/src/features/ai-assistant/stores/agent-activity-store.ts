import { create } from 'zustand';

export interface AgentActivity {
  /** Run conversations use their own workspace. Never open one in the general agent. */
  scope?: string;
  /** The conversation with a turn in flight. */
  conversationId: string;
  /** Its title, from the live transcript: a first turn isn't saved until it ends. */
  title: string;
  /** When its turn started (ms): where an unsaved first turn sorts among saved conversations. */
  since: number;
  /** What it is doing, in one line (see currentActivity). */
  line: string;
  /** Stops the turn. */
  stop: () => void;
}

/**
 * The history sheet and the live bar share the same activity records.
 * Each conversation can keep running when its screen is out of view.
 * Runtime only; nothing is running after a restart.
 */
interface AgentActivityState {
  /** By conversation id. */
  runs: Record<string, AgentActivity>;
  report: (conversationId: string, activity: AgentActivity | null) => void;
}

export const useAgentActivityStore = create<AgentActivityState>()((set) => ({
  runs: {},
  report: (conversationId, activity) =>
    set((state) => {
      const { [conversationId]: _, ...rest } = state.runs;
      return { runs: activity ? { ...rest, [conversationId]: activity } : rest };
    }),
}));

/** Running turns, the most recently started first. */
export function runningTurns(runs: Record<string, AgentActivity>): AgentActivity[] {
  return Object.values(runs)
    .filter((item) => !item.scope)
    .sort((a, b) => b.since - a.since);
}
