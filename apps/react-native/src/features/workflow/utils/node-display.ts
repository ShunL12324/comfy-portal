import type { NodeSchema } from '@/services/node-schema';
import type { Node } from '../types';
import { prefixChain, subgraphTitle, type TreeItem } from './node-tree';

/** Local choices for one binding or one private draft. Only bypasses affect a queued prompt. */
export interface NodeDisplay {
  bypassed: string[];
  /** An ordinary canvas group has no subgraph prefix. Remember the exact membership
   * and which nodes were already bypassed, so enabling it only restores the others. */
  bypassGroups?: { members: string[]; retained: string[] }[];
  /** Absence means suggested pins. An explicit empty list must remain empty. */
  pinnedIds?: string[];
}

export const EMPTY_NODE_DISPLAY: NodeDisplay = Object.freeze({ bypassed: [] });

export type SchemaLookup = (classType: string) => NodeSchema | null | undefined;
export type DisplayContext = { schema: SchemaLookup };

export function bypassedBy(id: string, bypassed: string[]): string | null {
  // The outermost wins: bypassing a subgraph skips everything inside it as one unit.
  for (const key of [...prefixChain(id), id]) if (bypassed.includes(key)) return key;
  return null;
}

/** A node's display title: its title on the desktop, else the class's display name, else the class. */
export function nodeTitle(node: Node, schema?: NodeSchema | null): string {
  return node._meta?.title?.trim() || schema?.io?.displayName?.trim() || node.class_type || 'Unknown node';
}

export function itemTitle(item: TreeItem, ctx: DisplayContext): string {
  return item.kind === 'node' ? nodeTitle(item.node, ctx.schema(item.node.class_type)) : subgraphTitle(item.id);
}

/**
 * The class as a row's meta names it, only when it says more than the title: the server's display name
 * (`CLIP Text Encode`), else the exact class (`CLIPTextEncode`, `exact`, so it is set in mono).
 */
export function nodeClassLabel(node: Node, schema?: NodeSchema | null): { label: string; exact: boolean } | null {
  const title = nodeTitle(node, schema).trim().toLowerCase();
  const displayName = schema?.io?.displayName;
  const label = displayName || node.class_type;
  if (!label) return null;
  if (label.trim().toLowerCase() === title || node.class_type?.trim().toLowerCase() === title) return null;
  return { label, exact: !displayName };
}

/** A search as rows match it: trimmed, lower case, without the `#` of an id. */
export function normalizeNodeQuery(query: string): string {
  return query.trim().toLowerCase().replace(/^#/, '');
}

/** Whether an item matches a normalised query by its title, display name, exact class or id. */
export function itemMatches(item: TreeItem, ctx: DisplayContext, needle: string): boolean {
  if (!needle) return true;
  const parts = [itemTitle(item, ctx), item.id];
  if (item.kind === 'node') parts.push(ctx.schema(item.node.class_type)?.io?.displayName ?? '', item.node.class_type);
  return parts.join('\n').toLowerCase().includes(needle);
}
