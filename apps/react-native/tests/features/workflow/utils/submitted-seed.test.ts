import { submittedSeed } from '@/features/workflow/utils/seed-control';
import type { Workflow } from '@/features/workflow/types';

const sampler = { id: '8', class_type: 'KSampler', inputs: { seed: 0 } };
const refine = { id: '30:1', class_type: 'KSamplerAdvanced', inputs: { noise_seed: 84 } };

test('the source card shows zero and never guesses across samplers, links or absent seeds', () => {
  const graph = (...nodes: unknown[]) => Object.fromEntries(nodes.map((node, id) => [id, node])) as Workflow;
  expect(submittedSeed(graph(sampler))).toBe(0);
  expect(submittedSeed(graph(refine))).toBe(84);
  expect(submittedSeed(graph(sampler, refine))).toBeUndefined();
  expect(submittedSeed(graph({ ...sampler, inputs: { seed: ['1', 0] } }))).toBeUndefined();
  expect(submittedSeed(graph({ ...sampler, inputs: { seed: -1 } }))).toBeUndefined();
  expect(submittedSeed(graph())).toBeUndefined();
});
