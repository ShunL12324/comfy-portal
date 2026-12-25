import type { Workflow, Node } from '../types';

/**
 * Random / Fixed seeds ("control after generate"). Applied when a run is queued, to every node in the
 * workflow, so a seed changes whether or not its card is on screen: inside a closed group or
 * scrolled out of the list.
 */

export interface SeedInput {
  /** Sampler nodes call it `seed`; noise nodes call it `noise_seed`. */
  input: string;
  /**
   * Whether it starts Random. Nodes whose seed only decides whether a cached result is reused, rather than
   * what gets generated, start Fixed.
   */
  defaultRandom: boolean;
}

/** The seed inputs the Run page offers Random / Fixed for, by node class. */
export const SEED_INPUTS: Readonly<Record<string, readonly SeedInput[]>> = {
  KSampler: [{ input: 'seed', defaultRandom: true }],
  KSamplerAdvanced: [{ input: 'noise_seed', defaultRandom: true }],
  RandomNoise: [{ input: 'noise_seed', defaultRandom: true }],
  OpenAICompatibleChat: [{ input: 'seed', defaultRandom: false }],
  // rgthree's own -1/-2/-3 (randomise, increment, decrement) are its frontend's; the app's Random replaces them.
  'Seed (rgthree)': [{ input: 'seed', defaultRandom: true }],
};

const OPTIONAL_SEEDS = [
  { input: 'seed', defaultRandom: false },
  { input: 'noise_seed', defaultRandom: false },
] as const;

/** Do not randomise an extension's saved seed until the user explicitly chooses it. */
export function seedInputs(node: Pick<Node, 'class_type' | 'inputs'>): readonly SeedInput[] {
  return (
    SEED_INPUTS[node.class_type] ?? OPTIONAL_SEEDS.filter(({ input }) => Number.isSafeInteger(node.inputs?.[input]))
  );
}

export function seedStartsRandom(classType: string, input: string): boolean {
  return SEED_INPUTS[classType]?.find((seed) => seed.input === input)?.defaultRandom ?? false;
}

/** The key of one seed's mode within a workflow. */
export function seedModeKey(nodeId: string, input: string): string {
  return `${nodeId}\n${input}`;
}

/**
 * ComfyUI accepts seeds up to 2^64-1, which JS numbers can't represent exactly, so cap at the largest
 * integer we can round-trip losslessly. Going lower would silently truncate seeds from workflows authored
 * elsewhere.
 */
export const MAX_SEED = Number.MAX_SAFE_INTEGER;

/**
 * The new value of every Random seed in `workflow` for the next run. `modes` holds the user's choices by
 * `seedModeKey` (true: Random); a seed without one uses its default. A seed wired to another node is left
 * alone.
 */
export function nextRandomSeeds(
  workflow: Workflow,
  modes: Readonly<Record<string, boolean>>,
  random: () => number,
  fixedByDefault = false,
  limits?: Readonly<Record<string, number>>,
): { nodeId: string; inputKey: string; value: number }[] {
  const updates: { nodeId: string; inputKey: string; value: number }[] = [];
  for (const [nodeId, node] of Object.entries(workflow)) {
    for (const { input, defaultRandom } of seedInputs(node)) {
      if (!(input in (node.inputs ?? {})) || Array.isArray(node.inputs[input])) continue;
      if (!(modes[seedModeKey(nodeId, input)] ?? (!fixedByDefault && defaultRandom))) continue;
      const cap = limits?.[seedModeKey(nodeId, input)] ?? MAX_SEED;
      updates.push({ nodeId, inputKey: input, value: random() % (cap + 1) });
    }
  }
  return updates;
}

/** Use only a unique literal on the exact submitted graph. A batch index is
 * not a seed and a later sampler must never stand in for the first one. */
export function submittedSeed(graph: Workflow | undefined): number | undefined {
  let seed: number | undefined;
  for (const node of Object.values(graph ?? {})) {
    for (const { input } of seedInputs(node)) {
      const value = node.inputs[input];
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || seed !== undefined) return;
      seed = value;
    }
  }
  return seed;
}
