import { rejectedRepair, sameAttempt } from '@/features/generation/stores/run-failure-store';
import { memoryCanvas, runIssue } from '@/features/generation/utils/run-issue';
import type { Node, Workflow } from '@/features/workflow/types';

const node = (id: string, class_type: string, inputs: Record<string, unknown>): Node => ({
  id,
  class_type,
  _meta: undefined,
  inputs,
});
const graph: Workflow = {
  a: node('a', 'CheckpointLoaderSimple', { ckpt_name: 'abc' }),
  b: node('b', 'EmptyLatentImage', { width: 640, height: 640 }),
  c: node('c', 'EmptyLatentImage', { width: 320, height: 240 }),
  '2:3': node('2:3', 'KSampler', { model: ['a', 0], latent: ['b', 0] }),
};
test('only a rejected checkpoint field opens the model picker, without leaking input text', () => {
  const error = {
    node_errors: {
      a: { errors: [{ details: 'ckpt_name: anything' }] },
      '2:3': { errors: [{ details: 'bad sampler' }] },
    },
  };
  expect(rejectedRepair(JSON.stringify(error), 'a', graph)).toBe('checkpoint');
  expect(rejectedRepair(JSON.stringify(error), '2:3', graph)).toBe('sampler');
  expect(rejectedRepair('html', 'a', graph)).toBeUndefined();
  expect(
    rejectedRepair(JSON.stringify({ node_errors: { a: { errors: [{ details: 'other: ckpt_name' }] } } }), 'a', graph),
  ).toBeUndefined();
  expect(runIssue({ kind: 'rejected', nodeId: 'a', repair: 'checkpoint', message: 'private' }, graph)).toEqual({
    title: 'Model not found',
    detail: 'Select an installed checkpoint.',
    label: 'Choose model',
    action: 'model',
    node: 'a',
  });
});
test('memory scope follows links, not the first canvas in a graph. Multiple and cyclic inputs are safe', () => {
  expect(memoryCanvas(graph, '2:3')).toBe('b');
  expect(memoryCanvas(graph)).toBeUndefined();
  expect(memoryCanvas({ ...graph, outer: node('outer', 'Link', { x: ['outer', 0] }) }, 'outer')).toBeUndefined();
  expect(runIssue({ kind: 'failed', message: '', nodeId: '2:3', repair: 'size' }, graph)).toMatchObject({
    label: 'Adjust size',
    action: 'edit',
    node: 'b',
  });
});
test('only a stopped attempt repeats. Download, confirmation and empty output prompt different repairs', () => {
  const recover = { kind: 'failed', message: '', retryable: true } as const;
  expect(runIssue(recover, graph).action).toBe('retry');
  expect(runIssue({ ...recover, kind: 'uncertain' }, graph).action).toBe('queue');
  expect(runIssue({ ...recover, kind: 'save' }, graph).action).toBe('download');
  expect(runIssue({ ...recover, repair: 'outputs' }, graph).action).toBe('nodes');
});
test('the same prompt id cannot rebind after a connection change, workflow change or resubmission', () => {
  const pending = { serverId: 'a', workflowId: 'b', promptId: 'c', destination: 'd', queuedAt: 900 };
  expect(sameAttempt({ ...pending }, pending)).toBe(true);
  for (const changed of [
    { serverId: 'another' },
    { workflowId: 'another' },
    { destination: 'again' },
    { queuedAt: 4 },
    { promptId: 'next' },
  ])
    expect(sameAttempt({ ...pending, ...changed }, pending)).toBe(false);
});
