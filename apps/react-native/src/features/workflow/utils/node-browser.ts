import type { Node } from '../types';
import { itemTitle, normalizeNodeQuery, type DisplayContext, type NodeDisplay } from './node-display';
import { descendantNodes, type TreeItem, type TreeNodeItem, type TreeSubgraphItem } from './node-tree';
import { displayedParameter, groupRunItems, runItemMatches } from './run-nodes';

export interface NodeGroup {
  key: string;
  name: string;
  prefix?: string;
  rows: TreeNodeItem[];
  children: NodeGroup[];
  members: string[];
}

const asRows = (items: TreeItem[]) => items.filter((item): item is TreeNodeItem => item.kind === 'node');

function branches(items: TreeItem[]): NodeGroup[] {
  const graphs = items.filter((item): item is TreeSubgraphItem => item.kind === 'subgraph');
  return graphs.map((graph, index) => {
    const rows = asRows(graph.items);
    const first = rows[0]?.node._meta;
    const name = [first?.group_title, first?.group, first?.subgraph_title, first?.title].find(
      (label): label is string => typeof label === 'string' && !!label.trim(),
    );
    return {
      key: 'subgraph:' + graph.id,
      name: name?.trim() || 'Subgraph' + (graphs.length > 1 ? ' ' + (index + 1) : ''),
      prefix: graph.id,
      rows,
      children: branches(graph.items),
      members: descendantNodes(graph).map((item) => item.id),
    };
  });
}

export function nodeGroups(tree: TreeItem[]): NodeGroup[] {
  const groups = groupRunItems(asRows(tree)).map(({ name, items }) => ({
    name,
    key: 'group:' + name,
    rows: asRows(items),
    children: [],
    members: items.map((x) => x.id),
  }));
  return [...groups, ...branches(tree)];
}

function modelName(node: Node) {
  for (const key of ['lora_name', 'ckpt_name', 'unet_name', 'model_name', 'clip_name1']) {
    const value = node.inputs?.[key];
    if (typeof value !== 'string' || !value.trim()) continue;
    const label = displayedParameter(key, value);
    if (label !== 'Media reference') return label.replace(/\.(safetensors|ckpt)$/i, '');
  }
  return '';
}

/** Compute labels once per graph and schema revision. No IDs or arbitrary string values are
 * exposed to disambiguate repeated names. Titles never change a workflow's own metadata. */
export function nodeLabels(groups: NodeGroup[], ctx: DisplayContext) {
  const names = new Map<string, string>();
  const duplicates = new Map<string, { id: string; fields: string[] }[]>();
  function visit(group: NodeGroup) {
    if (group.prefix) names.set(group.prefix, group.name);
    for (const item of group.rows) {
      const title = itemTitle(item, ctx);
      const value = item.node.inputs?.value;
      const fields = [
        modelName(item.node),
        group.name,
        typeof value === 'number' || typeof value === 'boolean' ? String(value) : '',
        title === item.node.class_type ? '' : item.node.class_type,
      ];
      const rows = duplicates.get(title) ?? [];
      rows.push({ id: item.id, fields });
      duplicates.set(title, rows);
    }
    group.children.forEach(visit);
  }
  groups.forEach(visit);
  for (const [title, rows] of duplicates) {
    if (rows.length === 1) {
      names.set(rows[0].id, title);
      continue;
    }
    const counts = rows[0].fields.map(() => new Map<string, number>());
    for (const { fields } of rows) fields.forEach((item, i) => counts[i].set(item, (counts[i].get(item) ?? 0) + 1));
    rows.forEach(({ id, fields }, index) => {
      const note = fields.find((item, i) => item && item !== title && counts[i].get(item) === 1);
      names.set(id, title + ' · ' + (note ?? index + 1));
    });
  }
  return names;
}

export function matchingNodes(
  nodes: TreeNodeItem[],
  ctx: DisplayContext,
  query: string,
  label: (id: string) => string,
) {
  const term = normalizeNodeQuery(query);
  const exact = nodes.find(({ id }) => id.toLowerCase() === term);
  if (exact) return [exact];
  if (query.trim().startsWith('#')) return nodes.filter(({ id }) => id.toLowerCase().includes(term));
  return nodes.filter((item) => runItemMatches(item, ctx, term) || label(item.id).toLowerCase().includes(term));
}

/** A named canvas group is a selection of nodes. A real subgraph is a typed
 * pass-through unit, so its own ID is used by the execution planner. */
export function sameMembers(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const set = new Set(right);
  return left.every((id) => set.has(id));
}

export function changeBypass(display: NodeDisplay, keys: string[], bypass: boolean, group = false): NodeDisplay {
  const current = display.bypassed;
  const members = new Set(keys);
  const saved = group ? display.bypassGroups?.find((entry) => sameMembers(entry.members, keys)) : undefined;
  const next = bypass
    ? [...new Set([...current, ...keys])]
    : current.filter((key) => !members.has(key) || saved?.retained.includes(key));
  if (next.length === current.length) return display;
  const updated: NodeDisplay = { ...display, bypassed: next };
  const groups = (display.bypassGroups ?? []).filter((entry) => !entry.members.some((id) => members.has(id)));
  if (group && bypass) groups.push({ members: keys, retained: current.filter((key) => members.has(key)) });
  if (groups.length) updated.bypassGroups = groups;
  else delete updated.bypassGroups;
  return updated;
}
