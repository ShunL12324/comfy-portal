import { useSyncExternalStore } from 'react';
import type { Workflow } from '../types';
import type { NodeInputUpdate } from './workflow-store';

/** An editor key is never a library binding or a navigation parameter. */
const PREFIX = 'reuse:';
export function draftKey(serverId: string, workflowId: string, assetId: string) {
  return PREFIX + JSON.stringify([serverId, workflowId, assetId]);
}

export const isDraftKey = (id: string) => id.startsWith(PREFIX);

interface Draft {
  graph: Workflow;
  versions: WeakSet<Workflow>;
  serverId: string;
  guards: Set<() => boolean>;
  source: object;
  snapshot: Workflow;
}

const active = new Map<string, Draft>();
// Reopening the same work in this session restores the edits. A deleted or
// replaced work can never lend them to another item using its path or name.
const edits = new WeakMap<object, { key: string; graph: Workflow }>();
const listeners = new Set<() => void>();

function publish() {
  listeners.forEach((refresh) => refresh());
}

function subscribe(refresh: () => void) {
  listeners.add(refresh);
  return () => listeners.delete(refresh);
}

/** Owned by the mounted Run screen, after it has verified the saved work,
 * binding, and connection. Never register an asset merely by following a URL. */
export function mountRunDraft(
  serverId: string,
  workflowId: string,
  asset: { id: string },
  snapshot: Workflow,
  current: () => boolean,
) {
  if (!current()) return;
  const key = draftKey(serverId, workflowId, asset.id);
  let draft = active.get(key);
  if (!draft || draft.source !== asset || !valid(draft)) {
    const saved = edits.get(asset);
    const graph: Workflow = JSON.parse(JSON.stringify(saved?.key === key ? saved.graph : snapshot));
    draft = { graph, versions: new WeakSet([graph]), source: asset, snapshot, guards: new Set(), serverId };
    active.set(key, draft);
  }
  draft.guards.add(current);
  publish();
  return () => {
    draft.guards.delete(current);
    if (!draft.guards.size && active.get(key) === draft) {
      active.delete(key);
      publish();
    }
  };
}

function valid(draft: Draft) {
  for (const check of draft.guards) if (check()) return true;
  return false;
}

export function draftGraph(key: string, serverId?: string) {
  const draft = active.get(key);
  if (!draft || (serverId !== undefined && draft.serverId !== serverId) || !valid(draft)) return;
  return draft.graph;
}

export function useDraftGraph(key: string) {
  const read = () => draftGraph(key);
  return useSyncExternalStore(subscribe, read, read);
}

export function getRunDraft(serverId: string, workflowId: string, reuseAssetId: string) {
  return draftGraph(draftKey(serverId, workflowId, reuseAssetId));
}

/** Copy only touched nodes. Reject a stale or incomplete batch as a whole. */
export function editDraft(key: string, updates: readonly NodeInputUpdate[], expected?: Workflow): boolean {
  const draft = active.get(key);
  if (!draft || !valid(draft) || (expected && !draft.versions.has(expected))) return false;
  const before = draft.graph;
  let next = before;
  for (const { nodeId, inputKey, value } of updates) {
    if (!Object.hasOwn(next, nodeId)) return false;
    const node = next[nodeId];
    if (!node?.inputs || typeof node.inputs !== 'object' || Array.isArray(node.inputs)) return false;
    if (expected) {
      const previous = expected[nodeId];
      if (
        !previous?.inputs ||
        previous.class_type !== node.class_type ||
        !Object.is(previous.inputs[inputKey], before[nodeId].inputs[inputKey])
      )
        return false;
    }
    if (Object.is(node.inputs[inputKey], value)) continue;
    if (next === before) next = { ...before };
    const owned = value === undefined ? value : JSON.parse(JSON.stringify(value));
    next[nodeId] = { ...node, inputs: { ...node.inputs, [inputKey]: owned } };
  }
  if (next !== before) {
    draft.graph = next;
    draft.versions.add(next);
    edits.set(draft.source, { key, graph: next });
    publish();
  }
  return true;
}

export function updateRunDraft(
  serverId: string,
  workflowId: string,
  reuseAssetId: string,
  updates: readonly NodeInputUpdate[],
  expected?: Workflow,
) {
  return editDraft(draftKey(serverId, workflowId, reuseAssetId), updates, expected);
}

/** Restore this copy only. Unlike an ordinary edit it also revokes assistant
 * proposals captured before the reset, even for values that happen to match. */
export function restoreDraft(key: string, expected: Workflow) {
  const draft = active.get(key);
  if (!draft || !valid(draft) || draft.graph !== expected) return false;
  const copy: Workflow = JSON.parse(JSON.stringify(draft.snapshot));
  draft.graph = copy;
  draft.versions = new WeakSet([copy]);
  edits.delete(draft.source);
  publish();
  return true;
}
