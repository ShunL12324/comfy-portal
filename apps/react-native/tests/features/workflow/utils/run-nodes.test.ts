import type { Node, Workflow } from '@/features/workflow/types';
import { buildNodeTree } from '@/features/workflow/utils/node-tree';
import {
  displayedParameter,
  groupRunItems,
  initialPins,
  inputSources,
  runItemMatches,
  runNodeSummary,
  sharedImageTarget,
} from '@/features/workflow/utils/run-nodes';

const node = (id: string, type: string, inputs: Node['inputs'], meta?: Node['_meta']): Node => ({
  id,
  class_type: type,
  inputs,
  _meta: meta,
});

const graph: Workflow = {
  '8': node('8', 'LoadImage', { image: 'test.png' }),
  '9': node('9', 'CLIPTextEncode', { text: 'clouds' }, { title: 'Negative' }),
  '10': node('10', 'CLIPTextEncode', { text: 'misty hills' }, { title: 'Positive' }),
  '11': node('11', 'CheckpointLoaderSimple', { ckpt_name: 'sdxl/model.safetensors' }),
  '22:1': node('22:1', 'Seed', { seed: 42 }),
  '24': node('24', 'KSamplerAdvanced', { steps: 6, cfg: 1.5, noise_seed: ['22:1', 0] }, { group: 'High noise' }),
  '30': node('30', 'KSamplerAdvanced', { steps: 10, cfg: 3, noise_seed: ['22:1', 0] }, { group: 'Low noise' }),
};
test('groups respect explicit names and keep same-name samplers distinct with their own controls', () => {
  const tree = buildNodeTree(graph);
  const groups = groupRunItems(tree);
  expect(groups.map((g) => g.name)).toEqual([
    'Inputs & size',
    'Prompts & guidance',
    'Models',
    'Subgraphs',
    'High noise',
    'Low noise',
  ]);
  expect(groups[1].items.map((i) => i.id)).toEqual(['9', '10']);
  expect(groups[4].items.map((i) => i.id)).toEqual(['24']);
  expect(runNodeSummary(graph['24'])).toBe('6 steps · CFG 1.5');
  expect(runNodeSummary(graph['30'])).toBe('10 steps · CFG 3');
  expect(runNodeSummary(graph['11'])).toBe('model.safetensors');
  expect(runNodeSummary(node('12', 'Custom', { api_key: 'secret', text: 'private' }))).toBe('Custom');
  expect(initialPins(graph)).toEqual(['8', '10', '11']);
});
test('search includes input names, group, class and IDs without searching values', () => {
  const item = { kind: 'node' as const, id: '24', node: graph['24'] };
  const ctx = { schema: () => null };
  for (const needle of ['noise seed', 'noise_seed', 'ksampler', 'high noise', '24'])
    expect(runItemMatches(item, ctx, needle)).toBe(true);
  expect(runItemMatches(item, ctx, '1.5')).toBe(false);
});
test('connections retain each input name and output slot, and group upstream sources without flattening subgraph IDs', () => {
  const workflow: Workflow = {
    ...graph,
    '32': node('32', 'Custom', { a: ['24', 1], b: ['24', 0], c: ['missing', 0], d: [0, 0, 0] }),
  };
  expect(inputSources(workflow['24'])).toEqual([{ source: '22:1', ports: [{ input: 'noise_seed', slot: 0 }] }]);
  expect(inputSources(workflow['32'])).toEqual([
    {
      source: '24',
      ports: [
        { input: 'a', slot: 1 },
        { input: 'b', slot: 0 },
      ],
    },
    { source: 'missing', ports: [{ input: 'c', slot: 0 }] },
  ]);
  expect(inputSources(workflow['22:1'])).toEqual([]);
});
test('a share never uploads into a stale, linked or unrelated target', () => {
  expect(sharedImageTarget(graph, '8')).toBe('8');
  expect(sharedImageTarget(graph, '11')).toBeUndefined();
  expect(sharedImageTarget(graph, 'missing')).toBeUndefined();
  expect(sharedImageTarget({ '8': node('8', 'LoadImage', { image: ['9', 1] }) }, '8')).toBeUndefined();
  expect(sharedImageTarget({ '8': node('8', 'MiniMaxLoadImageOptional', { image: 'none' }) }, '8')).toBe('8');
});

test.each([
  'https://images.local/photo.png?token=hidden',
  'relative/path.jpg?token=hidden',
  'file:///library/latest.jpg',
  'C:\\users\\name\\secret.png',
  'data:image/png;base64,encoded',
  '//private/photo.png',
])('a media reference has the same safe name on a pinned row and in Parameters (%s)', (name) => {
  expect(runNodeSummary(node('7', 'LoadImage', { image: name }))).toBe('Media reference');
  expect(displayedParameter('image', name)).toBe('Media reference');
});
test('independent samplers, including a nested pass at seed zero, stay in order beside the prompt', () => {
  const prompt = node('2', 'CLIPTextEncode', { text: 'winter' });
  const first = node('5', 'KSampler', { seed: 90, steps: 22 });
  const second = node('30:6', 'KSamplerAdvanced', { noise_seed: 0, steps: 15 });
  const graph = { '2': prompt, '5': first, '30:6': second };
  expect(initialPins(graph)).toEqual(['2', '5', '30:6']);
  expect(runNodeSummary(first)).toBe('Seed 90 · 22 steps');
  expect(runNodeSummary(second)).toBe('Seed 0 · 15 steps');
});

test('creation summaries match the actual seed mode without repeating every sampler detail', () => {
  const sampler = node('5', 'KSampler', { seed: 0, steps: 20, cfg: 7, sampler_name: 'euler' });
  expect(runNodeSummary(sampler, { random: true, brief: true })).toBe('Random · 20 steps');
  expect(runNodeSummary(sampler, { random: false, brief: true })).toBe('Seed 0 · 20 steps');
  expect(runNodeSummary(sampler, { random: true })).toBe('Random · 20 steps · CFG 7 · euler');
  expect(runNodeSummary(sampler)).toBe('Seed 0 · 20 steps · CFG 7 · euler');
});
