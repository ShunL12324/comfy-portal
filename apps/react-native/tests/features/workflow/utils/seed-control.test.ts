import { nextRandomSeeds, seedModeKey, seedStartsRandom } from '@/features/workflow/utils/seed-control';
import type { Workflow } from '@/features/workflow/types';

const node = (class_type: string, inputs: Record<string, unknown>) => ({ class_type, inputs, _meta: undefined }) as any;

const workflow: Workflow = {
  '3': node('KSampler', { seed: 1, steps: 20 }),
  '12:4': node('RandomNoise', { noise_seed: 2 }),
  '12:5:1': node('KSamplerAdvanced', { noise_seed: 3 }),
  '20': node('OpenAICompatibleChat', { seed: 4, prompt: 'hi' }),
  '21': node('KSampler', { seed: ['30', 0] }),
  '22': node('CLIPTextEncode', { text: 'a seed of doubt' }),
};

let next = 100;
const random = () => ++next;
beforeEach(() => {
  next = 100;
});

describe('nextRandomSeeds', () => {
  it('changes every Random seed by default, at any depth, and leaves Fixed and wired seeds alone', () => {
    expect(nextRandomSeeds(workflow, {}, random)).toEqual([
      { nodeId: '3', inputKey: 'seed', value: 101 },
      { nodeId: '12:4', inputKey: 'noise_seed', value: 102 },
      { nodeId: '12:5:1', inputKey: 'noise_seed', value: 103 },
    ]);
  });

  it("follows the user's choices over the defaults", () => {
    const modes = { [seedModeKey('3', 'seed')]: false, [seedModeKey('20', 'seed')]: true };
    expect(nextRandomSeeds(workflow, modes, random).map((update) => update.nodeId)).toEqual(['20', '12:4', '12:5:1']);
  });

  it('skips a node without the input', () => {
    expect(nextRandomSeeds({ '1': node('KSampler', { steps: 4 }) }, {}, random)).toEqual([]);
  });
});

test('seedStartsRandom: samplers and noise start Random, a cache seed starts Fixed', () => {
  expect(seedStartsRandom('KSampler', 'seed')).toBe(true);
  expect(seedStartsRandom('RandomNoise', 'noise_seed')).toBe(true);
  expect(seedStartsRandom('OpenAICompatibleChat', 'seed')).toBe(false);
});

describe("rgthree's Seed", () => {
  it('starts Random like a sampler seed', () => {
    expect(seedStartsRandom('Seed (rgthree)', 'seed')).toBe(true);
    const seeds = nextRandomSeeds({ '5': node('Seed (rgthree)', { seed: -1 }) }, {}, random);
    expect(seeds).toEqual([{ nodeId: '5', inputKey: 'seed', value: 101 }]);
  });
});

test('extension seeds keep zero, opt in independently and honour narrower bounds', () => {
  const custom = {
    '30:2': node('FilmGrain', { seed: 0, noise_seed: 42 }),
    '30:3': node('FilmGrain', { seed: ['30:1', 0] }),
  };
  expect(seedStartsRandom('FilmGrain', 'seed')).toBe(false);
  expect(nextRandomSeeds(custom, {}, random)).toEqual([]);
  const key = seedModeKey('30:2', 'noise_seed');
  expect(nextRandomSeeds(custom, { [key]: true }, random, false, { [key]: 15 })).toEqual([
    { nodeId: '30:2', inputKey: 'noise_seed', value: 5 },
  ]);
  expect(nextRandomSeeds(custom, { [seedModeKey('30:2', 'seed')]: true }, random, true)).toEqual([
    { nodeId: '30:2', inputKey: 'seed', value: 102 },
  ]);
});
