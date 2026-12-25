import {
  buildNodeTree,
  compareNodeIds,
  coveredBy,
  descendantNodes,
  flattenTree,
  indexSubgraphs,
  parentPrefix,
  prefixChain,
} from '@/features/workflow/utils/node-tree';
import { fakeWorkflow } from '../fixtures/node-display';

describe('ids', () => {
  it('reads the layer and the instance chain from an id', () => {
    expect(parentPrefix('5')).toBe('');
    expect(parentPrefix('12:3')).toBe('12');
    expect(parentPrefix('12:7:2')).toBe('12:7');
    expect(prefixChain('12:7:2')).toEqual(['12', '12:7']);
    expect(prefixChain('5')).toEqual([]);
  });

  it('covers a node by its own id or a subgraph around it, never a sibling prefix', () => {
    expect(coveredBy('12:3', '12')).toBe(true);
    expect(coveredBy('12', '12')).toBe(true);
    expect(coveredBy('120:3', '12')).toBe(false);
  });

  it('sorts segment by segment, numbers numerically, words after numbers', () => {
    expect(['10', '9', '12:7:2', '12:10', '12:3', 'b', 'a', '3'].sort(compareNodeIds)).toEqual([
      '3',
      '9',
      '10',
      '12:3',
      '12:7:2',
      '12:10',
      'a',
      'b',
    ]);
  });
});

describe('buildNodeTree', () => {
  const tree = buildNodeTree(fakeWorkflow());

  it('puts each subgraph in its place in the run order, as one item', () => {
    expect(tree.map((item) => `${item.kind}:${item.id}`)).toEqual([
      'node:1',
      'node:2',
      'node:3',
      'node:4',
      'node:5',
      'node:6',
      'node:7',
      'node:9',
      'node:10',
      'node:11',
      'subgraph:12',
      'node:13',
      'node:14',
    ]);
  });

  it('nests subgraphs and finds their nodes at every depth', () => {
    const index = indexSubgraphs(tree);
    expect([...index.keys()]).toEqual(['12', '12:7']);
    expect(index.get('12')!.items.map((item) => item.id)).toEqual(['12:1', '12:2', '12:3', '12:7']);
    expect(descendantNodes(index.get('12')!).map((item) => item.id)).toEqual([
      '12:1',
      '12:2',
      '12:3',
      '12:7:1',
      '12:7:2',
    ]);
  });

  it('flattens depth first with each item’s path', () => {
    const flat = flattenTree(tree).filter(({ item }) => item.id.startsWith('12'));
    expect(flat.map(({ item, path }) => `${item.id}@${path.join('/')}`)).toEqual([
      '12@',
      '12:1@12',
      '12:2@12',
      '12:3@12',
      '12:7@12',
      '12:7:1@12/12:7',
      '12:7:2@12/12:7',
    ]);
  });

  it('keeps the node objects it was given', () => {
    const workflow = fakeWorkflow();
    const first = buildNodeTree(workflow)[0];
    expect(first.kind === 'node' && first.node).toBe(workflow['1']);
  });
});
