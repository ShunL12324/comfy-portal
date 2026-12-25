import type { Workflow } from '../types';
import { nodeClassLabel, nodeTitle, normalizeNodeQuery } from './node-display';
import { compareNodeIds } from './node-tree';

/** One node of a graph as an item row reads it: its title, and its class only where it says more. */
export interface NodeRowData {
  id: string;
  title: string;
  classType: string;
  /** The class when it differs from the title. No server here, so it is the exact class, set in mono. */
  classLabel: string | null;
}

/** Every node of a graph, in id order, titled as the Run list titles it. */
export function workflowNodeRows(workflow: Workflow): NodeRowData[] {
  return Object.entries(workflow)
    .filter(([, node]) => node && typeof node === 'object' && typeof node.class_type === 'string')
    .map(([id, node]) => ({
      id,
      title: nodeTitle(node),
      classType: node.class_type,
      classLabel: nodeClassLabel(node)?.label ?? null,
    }))
    .sort((a, b) => compareNodeIds(a.id, b.id));
}

/** Search over the title, `#id` and class, as in Nodes. */
export function filterNodeRows(rows: NodeRowData[], query: string): NodeRowData[] {
  const needle = normalizeNodeQuery(query);
  if (!needle) return rows;
  return rows.filter((row) => [row.title, row.id, row.classType].join('\n').toLowerCase().includes(needle));
}
