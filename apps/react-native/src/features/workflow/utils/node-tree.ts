import type { Node, Workflow } from '../types';

/**
 * The prompt's subgraph structure, read from its ids.
 *
 * ComfyUI flattens a subgraph instance into its inner nodes, keyed by the instance path: `12:3` is
 * node 3 inside instance `12`, and `12:7:2` sits inside `12:7`. The instance itself never reaches
 * the prompt, so a prefix stands for it.
 */
export type TreeNodeItem = { kind: 'node'; id: string; node: Node };
export type TreeSubgraphItem = { kind: 'subgraph'; id: string; items: TreeItem[] };
export type TreeItem = TreeNodeItem | TreeSubgraphItem;

/** The layer an id sits in: `''` for the root, else its instance prefix (`12:7:2` → `12:7`). */
export function parentPrefix(id: string): string {
  const cut = id.lastIndexOf(':');
  return cut < 0 ? '' : id.slice(0, cut);
}

/** Every instance an id sits inside, outermost first: `12:7:2` → `['12', '12:7']`. */
export function prefixChain(id: string): string[] {
  const parts = id.split(':');
  return parts.slice(0, -1).map((_, index) => parts.slice(0, index + 1).join(':'));
}

/** Whether `id` is `key` itself or sits inside the subgraph `key`. */
export function coveredBy(id: string, key: string): boolean {
  return id === key || id.startsWith(`${key}:`);
}

/**
 * Run order: segment by segment, numerically where both segments are numbers, so `9` < `10` <
 * `10:2` < `11`. Non-numeric ids still sort, after numbers, rather than comparing as NaN.
 */
export function compareNodeIds(a: string, b: string): number {
  const left = a.split(':');
  const right = b.split(':');
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const x = left[index];
    const y = right[index];
    if (x === y) continue;
    const nx = /^\d+$/.test(x) ? Number(x) : NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) return nx - ny;
    if (!Number.isNaN(nx)) return -1;
    if (!Number.isNaN(ny)) return 1;
    return x < y ? -1 : 1;
  }
  return left.length - right.length;
}

function compareItems(a: TreeItem, b: TreeItem) {
  // An id that is both a node and a prefix should not happen; if it does, the node goes first.
  return compareNodeIds(a.id, b.id) || (a.kind === b.kind ? 0 : a.kind === 'node' ? -1 : 1);
}

/** The root layer of a workflow, with each subgraph as one item holding its own layer. */
export function buildNodeTree(workflow: Workflow): TreeItem[] {
  const root: TreeItem[] = [];
  const subgraphs = new Map<string, TreeSubgraphItem>();
  const layer = (prefix: string): TreeItem[] => {
    if (!prefix) return root;
    let subgraph = subgraphs.get(prefix);
    if (!subgraph) {
      subgraph = { kind: 'subgraph', id: prefix, items: [] };
      subgraphs.set(prefix, subgraph);
      layer(parentPrefix(prefix)).push(subgraph);
    }
    return subgraph.items;
  };
  for (const [id, node] of Object.entries(workflow)) layer(parentPrefix(id)).push({ kind: 'node', id, node });
  const sort = (items: TreeItem[]) => {
    items.sort(compareItems);
    for (const item of items) if (item.kind === 'subgraph') sort(item.items);
  };
  sort(root);
  return root;
}

/** Every subgraph in the tree, by prefix. */
export function indexSubgraphs(tree: TreeItem[]): Map<string, TreeSubgraphItem> {
  const index = new Map<string, TreeSubgraphItem>();
  const walk = (items: TreeItem[]) => {
    for (const item of items) {
      if (item.kind !== 'subgraph') continue;
      index.set(item.id, item);
      walk(item.items);
    }
  };
  walk(tree);
  return index;
}

/** Every node inside a subgraph, at any depth, in run order. */
export function descendantNodes(item: TreeItem): TreeNodeItem[] {
  if (item.kind === 'node') return [item];
  return item.items.flatMap(descendantNodes);
}

/** The tree in run order, depth first, each item with the subgraphs it sits in (outermost first). */
export function flattenTree(items: TreeItem[], path: string[] = []): { item: TreeItem; path: string[] }[] {
  return items.flatMap((item) => [
    { item, path },
    ...(item.kind === 'subgraph' ? flattenTree(item.items, [...path, item.id]) : []),
  ]);
}

/** The label a subgraph goes by. The prompt carries no instance name, so its id stands in. */
export function subgraphTitle(prefix: string): string {
  return prefix ? `Subgraph ${prefix}` : 'Nodes';
}
