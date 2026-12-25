import { displayedParameter } from '@/features/workflow/utils/run-nodes';
import { sensitiveInput as sensitive } from '@/features/workflow/utils/sensitive-input';
import type { Node, Workflow } from '@/features/workflow/types';
import type { NodeInputUpdate } from '@/features/workflow/stores/workflow-store';
import type { WidgetSpec } from '@/services/node-schema';
import * as Crypto from 'expo-crypto';
import { tool } from 'ai';
import { z } from 'zod';
import type { InputChange, InputValue } from './workflow-history';
import { isCurrent, matchRunConnection, type RunConnection, type WorkflowReview } from './workflow-review';

export interface WorkflowToolsContext {
  /** Resolved by both server and workflow ID. Undefined when that binding is gone. */
  getWorkflowData: () => Workflow | undefined;
  getConnection: () => RunConnection | undefined;
  updateNodeInputs: (updates: NodeInputUpdate[], expected: Workflow) => boolean | void;
  inputSpec?: (node: Node, key: string) => Promise<WidgetSpec | undefined>;
  review: WorkflowReview;
}

const STALE = 'The workflow changed since it was read. No edits were applied. Read it again before proposing changes.';
const MISSING = 'Error: This workflow is no longer available on this server.';
const CANCELLED = 'The user cancelled. Nothing was changed. Do not repeat the request.';
const scalar = (value: unknown): value is InputValue =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

const titleOf = (node: Node) => node._meta?.title || node.class_type || 'Unknown';
const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

async function nodeRev(node: Node): Promise<string> {
  const canonical = JSON.stringify([
    node.id,
    node.class_type,
    Object.keys(node.inputs ?? {})
      .sort()
      .map((key) => [key, node.inputs[key]]),
  ]);
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, canonical);
  return digest.slice(0, 16);
}

function inferType(value: InputValue) {
  if (typeof value === 'number') return 'number';
  if (value === 'enable' || value === 'disable') return 'toggle(enable|disable)';
  return typeof value;
}

/** The prompt names inputs. Values, including long prompts, come only from a specific read. */
export function serializeWorkflowIndex(data: Workflow): string {
  return Object.values(data)
    .sort((a, b) => parseInt(a.id, 10) - parseInt(b.id, 10))
    .map((node) => {
      const keys = Object.entries(node.inputs ?? {})
        .filter(([key, value]) => scalar(value) && !sensitive.test(key))
        .map(([key, value]) => `${key}: ${inferType(value)}`);
      return `[Node ${node.id}] ${node.class_type} (${JSON.stringify(titleOf(node))}) — ${keys.join(', ') || 'no editable inputs'}`;
    })
    .join('\n');
}

export async function describeNode(node: Node) {
  const inputs: Record<string, InputValue> = {};
  const connections: { input: string; nodeId: string; output: number }[] = [];
  for (const [key, value] of Object.entries(node.inputs ?? {})) {
    if (sensitive.test(key)) continue;
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && Number.isInteger(value[1])) {
      connections.push({ input: key, nodeId: value[0], output: value[1] });
    } else if (scalar(value))
      inputs[key] =
        typeof value === 'string' && displayedParameter(key, value) === 'Media reference' ? 'Media reference' : value;
  }
  return {
    node_id: node.id,
    title: titleOf(node),
    class_type: node.class_type,
    rev: await nodeRev(node),
    inputs,
    connections,
  };
}

function coerce(value: InputValue, before: InputValue, spec?: WidgetSpec): InputValue | undefined {
  if (spec?.kind === 'link') return undefined;
  if (typeof before === 'number') {
    if (typeof value === 'boolean' || String(value).trim() === '') return undefined;
    const number = Number(value);
    if (!Number.isFinite(number)) return undefined;
    if (spec?.kind === 'int' || spec?.kind === 'float') {
      if (spec.kind === 'int' && !Number.isInteger(number)) return undefined;
      if (spec.min !== undefined && number < spec.min) return undefined;
      if (spec.max !== undefined && number > spec.max) return undefined;
    }
    // CFG and denoise often start on a whole number but accept fractions.
    return number;
  }
  if (typeof before === 'boolean') {
    if ([true, 'true', 1].includes(value)) return true;
    if ([false, 'false', 0].includes(value)) return false;
    return undefined;
  }
  const next = String(value);
  if (spec?.kind === 'combo' && !spec.options.includes(next)) return undefined;
  if (before === 'enable' || before === 'disable') {
    if (['enable', 'true', '1', 'on'].includes(next.toLowerCase())) return 'enable';
    if (['disable', 'false', '0', 'off'].includes(next.toLowerCase())) return 'disable';
    return undefined;
  }
  return next;
}

const changeSchema = z.object({
  node_id: z.string(),
  input_key: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]),
  rev: z.string().describe('The revision returned by read_workflow for this node.'),
});

type CallOptions = { toolCallId: string; abortSignal?: AbortSignal };

export function createWorkflowTools(ctx: WorkflowToolsContext) {
  const { review } = ctx;
  const read_workflow = tool({
    description:
      'List nodes and editable input names, or provide node_id to read all editable values, links and revision. Read the specific node before editing.',
    inputSchema: z.object({ node_id: z.string().optional() }),
    execute: async ({ node_id }) => {
      const data = ctx.getWorkflowData();
      if (!data) return MISSING;
      if (!node_id) return serializeWorkflowIndex(data);
      if (!owns(data, node_id)) return `Error: Node "${node_id}" not found.`;
      return JSON.stringify(await describeNode(data[node_id]), null, 2);
    },
  });

  const propose = async (updates: z.infer<typeof changeSchema>[], { toolCallId, abortSignal }: CallOptions) => {
    const data = ctx.getWorkflowData();
    const connection = ctx.getConnection();
    if (!data || !connection) return MISSING;
    const matches = matchRunConnection(connection);
    const stillCurrent = () => matches(ctx.getConnection());
    const changes: InputChange[] = [];
    const fields = new Set<string>();
    const revisions = new Map<string, string>();
    for (const { node_id: nodeId, input_key: inputKey, value, rev } of updates) {
      if (!owns(data, nodeId)) return `Error: Node "${nodeId}" not found.`;
      const node = data[nodeId];
      const field = JSON.stringify([nodeId, inputKey]);
      if (fields.has(field)) return `Error: Duplicate input #${nodeId} ${inputKey}. No edits were applied.`;
      fields.add(field);
      const before = node.inputs?.[inputKey];
      if (!scalar(before) || !owns(node.inputs, inputKey) || sensitive.test(inputKey)) {
        return `Error: #${nodeId} ${inputKey} is connected, protected or unavailable. No edits were applied.`;
      }
      if (!revisions.has(nodeId)) revisions.set(nodeId, await nodeRev(node));
      if (rev !== revisions.get(nodeId)) return STALE;
      if (!stillCurrent()) return STALE;
      const spec = await ctx.inputSpec?.(node, inputKey);
      const after = coerce(value, before, spec);
      if (after === undefined) return `Error: Invalid value for #${nodeId} ${inputKey}. No edits were applied.`;
      if (!Object.is(before, after)) {
        changes.push({ nodeId, classType: node.class_type, inputKey, title: titleOf(node), before, after });
      }
    }
    // A crypto or schema lookup can yield to the editor. Re-read every referenced node,
    // including a field which already had the proposed value when we checked it.
    const matchesWorkflow = (current: Workflow) => updates.every(({ node_id }) => data[node_id] === current[node_id]);
    const unchanged = () => {
      const current = ctx.getWorkflowData();
      return current && matchesWorkflow(current) && stillCurrent();
    };
    if (!unchanged()) return STALE;
    if (!changes.length) return 'The inputs already have those values.';
    const decision = await review.request(toolCallId, { kind: 'edit', changes, matchesWorkflow, matches }, abortSignal);
    if (abortSignal?.aborted || decision === 'cancel') return CANCELLED;
    if (decision !== 'accept' || !unchanged()) return STALE;
    // No await between the last identity check and the one atomic store update.
    const applied = ctx.updateNodeInputs(
      changes.map(({ nodeId, inputKey, after }) => ({ nodeId, inputKey, value: after })),
      data,
    );
    if (applied === false) return STALE;
    review.history.push({ callId: toolCallId, changes, stillCurrent });
    return `Applied ${changes.map(({ nodeId, inputKey }) => `#${nodeId} ${inputKey}`).join(', ')}. Read again before editing.`;
  };

  const update_node_input = tool({
    description: 'Propose a single change. The user reviews it before it takes effect.',
    inputSchema: changeSchema,
    execute: (update, options) => propose([update], options),
  });

  const batch_update_nodes = tool({
    description:
      'Propose several input changes for review. They apply and undo together. Each requires the revision of its node.',
    inputSchema: z.object({ updates: z.array(changeSchema).min(1) }),
    execute: ({ updates }, options) => propose(updates, options),
  });

  const choose_node = tool({
    description:
      'Ask the user to choose one of several plausible nodes before editing. Provide their exact IDs from the workflow index.',
    inputSchema: z.object({ node_ids: z.array(z.string()).min(2).max(100) }),
    execute: async ({ node_ids }, { toolCallId, abortSignal }) => {
      const graph = ctx.getWorkflowData();
      const connection = ctx.getConnection();
      if (!graph || !connection) return MISSING;
      const nodes = [...new Set(node_ids)];
      if (nodes.length < 2 || nodes.some((id) => !owns(graph, id)))
        return 'Read the workflow again to find all candidate nodes.';
      const proposal = {
        kind: 'choose' as const,
        nodes,
        matchesWorkflow: (current: Workflow) => current === graph,
        matches: matchRunConnection(connection),
      };
      const decision = await review.request(toolCallId, proposal, abortSignal);
      if (abortSignal?.aborted || decision === 'cancel') return CANCELLED;
      if (typeof decision !== 'object' || !isCurrent(proposal, ctx.getWorkflowData(), ctx.getConnection()))
        return STALE;
      return JSON.stringify({ node_id: decision.nodeId });
    },
  });

  const run_workflow = tool({
    description: 'Ask the user to confirm Generate for this workflow. Only request it if they asked to generate.',
    inputSchema: z.object({}),
    execute: async (_, { toolCallId, abortSignal }) => {
      const original = ctx.getWorkflowData();
      const connection = ctx.getConnection();
      if (!original || !connection) return MISSING;
      const proposal = {
        kind: 'run' as const,
        matchesWorkflow: (current: Workflow) => current === original,
        matches: matchRunConnection(connection),
      };
      const decision = await review.request(toolCallId, proposal, abortSignal);
      if (abortSignal?.aborted || decision === 'cancel') return CANCELLED;
      const data = ctx.getWorkflowData();
      const server = ctx.getConnection();
      if (!proposal.matches(server)) {
        return 'The server connection changed. Nothing was submitted. Read again and request a new confirmation.';
      }
      if (decision !== 'accept' || !isCurrent(proposal, data, server)) {
        return 'The workflow changed. Nothing was generated. Read it again before requesting Generate.';
      }
      return review.generate(toolCallId)
        ? 'Generation requested. Check the queue for status.'
        : 'The workflow is not ready. Nothing was submitted.';
    },
  });

  const undo = tool({
    description: 'Undo the latest approved edit or batch. Preserves subsequent manual changes.',
    inputSchema: z.object({}),
    execute: async (_, { abortSignal }) => {
      const data = ctx.getWorkflowData();
      if (!data) return MISSING;
      if (abortSignal?.aborted) return CANCELLED;
      return review.history.undo(data, ctx.updateNodeInputs) ?? 'Changes undone. Read again before editing.';
    },
  });
  return { read_workflow, choose_node, update_node_input, batch_update_nodes, run_workflow, undo };
}
