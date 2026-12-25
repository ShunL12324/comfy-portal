import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import type { Workflow } from '../types';
import { applyBypass, isLink, type BypassResult, type DroppedLink } from './apply-bypass';
import { bypassedBy, nodeTitle, type NodeDisplay, type SchemaLookup } from './node-display';
import { subgraphTitle } from './node-tree';

/**
 * Classes that live only in the desktop UI's graph (notes, rgthree's relay and repeater): ComfyUI's own
 * export leaves them out of an API prompt, and the server has no such node to run. One that reaches a
 * workflow anyway (a hand-edited file) is shown, but never queued.
 */
export const UI_ONLY_CLASSES: ReadonlySet<string> = new Set([
  'Note',
  'MarkdownNote',
  'Mute / Bypass Relay (rgthree)',
  'Mute / Bypass Repeater (rgthree)',
]);

/** The workflow without its UI-only nodes; the same object when it has none. */
export function withoutUiOnlyNodes(workflow: Workflow): Workflow {
  const ids = Object.keys(workflow).filter((id) => UI_ONLY_CLASSES.has(workflow[id].class_type));
  if (ids.length === 0) return workflow;
  const prompt = { ...workflow };
  for (const id of ids) delete prompt[id];
  return prompt;
}

export type MissingSource = { consumer: string; input: string; self: boolean };

/**
 * Inspect the same graph we will send, including links a bypass has redirected.
 * Only a missing source or a direct self-link is certain locally. The server
 * owns validation of custom loop nodes and lazy branches.
 */
export function missingSources(workflow: Workflow): MissingSource[] {
  const problems: MissingSource[] = [];
  for (const [consumer, node] of Object.entries(workflow)) {
    for (const [input, value] of Object.entries(node.inputs ?? {})) {
      if (!isLink(value) || !Number.isInteger(value[1])) continue;
      const self = value[0] === consumer;
      if (self || !Object.hasOwn(workflow, value[0])) problems.push({ consumer, input, self });
    }
  }
  return problems;
}

export function sourceMessage(title: string, problem: MissingSource) {
  const label = parameterLabel(problem.input);
  return problem.self ? `${title} has a loop in its ${label} input.` : `${title} needs a source for ${label}.`;
}

export interface RunPromptCheck extends BypassResult {
  missing: MissingSource[];

  /** Required inputs a bypass cut: the server would refuse the prompt. */
  blocking: DroppedLink[];
  /** Every output node is bypassed, so the run would produce nothing. */
  noOutputs: boolean;
  /** The actual switch to enable, including a whole enclosing subgraph. */
  outputBypass?: string;
}

/** The prompt the phone queues: the workflow with this phone's bypasses applied. */
export function checkRunPrompt(workflow: Workflow, display: NodeDisplay, schema: SchemaLookup): RunPromptCheck {
  const result = applyBypass(workflow, display.bypassed, (node) => schema(node.class_type)?.io ?? undefined);
  const missing: MissingSource[] = [];
  let prompt = result.prompt;
  for (const link of missingSources(prompt)) {
    const node = prompt[link.consumer];
    const socket = schema(node.class_type)?.io?.inputs.find((item) => item.name === link.input);
    if (socket?.required !== false) {
      missing.push(link);
      continue;
    }
    // A disconnected optional socket can be omitted on the wire, never from the editor.
    if (prompt === result.prompt) prompt = { ...prompt };
    const inputs = { ...node.inputs };
    delete inputs[link.input];
    prompt[link.consumer] = { ...node, inputs };
  }
  const remaining = Object.values(prompt);
  const known = remaining.every((node) => schema(node.class_type)?.io);
  const noOutputs =
    result.removed.size > 0 && known && !remaining.some((node) => schema(node.class_type)?.io?.outputNode);
  const output = noOutputs && [...result.removed].find((id) => schema(workflow[id].class_type)?.io?.outputNode);
  return {
    ...result,
    prompt,
    missing,
    blocking: result.dropped.filter((link) => link.required),
    noOutputs,
    outputBypass: output ? (bypassedBy(output, display.bypassed) ?? undefined) : undefined,
  };
}

/** Why Generate refuses, in words, or `null` when the prompt can go. */
export function runRefusal(
  check: RunPromptCheck,
  workflow: Workflow,
  schema: SchemaLookup,
): { title: string; message: string } | null {
  const title = (id: string) =>
    workflow[id] ? nodeTitle(workflow[id], schema(workflow[id].class_type)) : subgraphTitle(id);
  const problem = check.missing[0];
  if (problem)
    return {
      title: 'Missing input',
      message: sourceMessage(title(problem.consumer), problem) + ' Check the source in the original workflow.',
    };
  const first = check.blocking[0];
  if (first) {
    const consumer = title(first.consumer);
    const more = check.blocking.length > 1 ? ` (and ${check.blocking.length - 1} more)` : '';
    return {
      title: "Can't queue this run",
      message: `${consumer} needs its ${first.input} input${more}. Enable ${title(first.bypass)}, or bypass ${consumer} too.`,
    };
  }
  if (check.noOutputs) {
    return { title: "Can't queue this run", message: 'Every output node is bypassed, so nothing would be saved.' };
  }
  return null;
}
