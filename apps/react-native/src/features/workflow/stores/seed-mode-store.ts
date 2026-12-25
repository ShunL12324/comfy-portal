import { create } from 'zustand';
import { fixedSeedSource } from './editor-graph';
import { seedModeKey, seedStartsRandom } from '../utils/seed-control';

interface SeedModeState {
  /** By workflow id, then `seedModeKey`: Random (true) or Fixed (false), where the user changed it. */
  modes: Record<string, Record<string, boolean>>;
  limits: Record<string, Record<string, number>>;
  setRandom: (
    workflowId: string,
    nodeId: string,
    input: string,
    random: boolean,
    defaultRandom: boolean,
    maximum?: number,
  ) => void;
}

const NO_MODES: Readonly<Record<string, boolean>> = Object.freeze({});

/**
 * Each seed's Random / Fixed choice on the Run page. It lives here rather than in the seed's card so it
 * survives the card unmounting (scrolled away, another layer open), and queueing reads it for every node.
 * Kept for the app session, like the card's state was; it isn't part of the workflow.
 */
export const useSeedModeStore = create<SeedModeState>()((set) => ({
  modes: {},
  limits: {},
  setRandom: (workflowId, nodeId, input, random, defaultRandom, maximum) =>
    set((state) => {
      const key = seedModeKey(nodeId, input);
      const current = state.modes[workflowId] ?? NO_MODES;
      const wanted = random === defaultRandom ? undefined : random;
      if (current[key] === wanted) return state;
      const next = { ...current };
      if (wanted === undefined) delete next[key];
      else next[key] = wanted;
      const limits = { ...state.limits[workflowId] };
      if (random && maximum !== undefined && Number.isSafeInteger(maximum) && maximum >= 0) limits[key] = maximum;
      else delete limits[key];
      return { limits: { ...state.limits, [workflowId]: limits }, modes: { ...state.modes, [workflowId]: next } };
    }),
}));

/** The user's seed choices for one workflow. */
export function seedModes(workflowId: string): Readonly<Record<string, boolean>> {
  return useSeedModeStore.getState().modes[workflowId] ?? NO_MODES;
}

/** Whether one seed is Random, and a setter for it. */
export function useSeedRandom(workflowId: string, nodeId: string, classType: string, input: string, maximum?: number) {
  const defaultRandom = !fixedSeedSource(workflowId) && seedStartsRandom(classType, input);
  const random = useSeedModeStore((state) => state.modes[workflowId]?.[seedModeKey(nodeId, input)] ?? defaultRandom);
  const setRandom = (next: boolean) =>
    useSeedModeStore.getState().setRandom(workflowId, nodeId, input, next, defaultRandom, maximum);
  return [random, setRandom] as const;
}

/** A restored work uses its recorded seed, including zero. */
export function resetSeedChoices(key: string) {
  useSeedModeStore.setState((state) => {
    if (!state.modes[key] && !state.limits[key]) return state;
    const { [key]: _modes, ...modes } = state.modes;
    const { [key]: _limits, ...limits } = state.limits;
    return { modes, limits };
  });
}
