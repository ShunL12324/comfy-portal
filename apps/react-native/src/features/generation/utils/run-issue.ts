import type { Workflow } from '@/features/workflow/types';
import type { RunFailure } from '../stores/run-failure-store';

/** Prefer the canvas feeding the failed sampler. If several inputs really
 * compete, leave the choice to the user rather than changing another branch. */
export function memoryCanvas(workflow: Workflow, from?: string) {
  const visited = new Set<string>();
  let next = from && workflow[from] ? [from] : Object.keys(workflow);
  while (next.length) {
    const inputs = new Set<string>();
    const canvases: string[] = [];
    for (const id of next) {
      if (visited.has(id)) continue;
      visited.add(id);
      const node = workflow[id];
      if (!node) continue;
      if (typeof node.inputs.width === 'number' && typeof node.inputs.height === 'number') canvases.push(id);
      for (const value of Object.values(node.inputs)) {
        if (
          Array.isArray(value) &&
          value.length === 2 &&
          typeof value[0] === 'string' &&
          typeof value[1] === 'number' &&
          workflow[value[0]]
        )
          inputs.add(value[0]);
      }
    }
    if (canvases.length) return canvases.length === 1 ? canvases[0] : undefined;
    next = [...inputs];
  }
}

type Issue = {
  title: string;
  detail: string;
  label: string;
  action: 'queue' | 'retry' | 'download' | 'nodes' | 'edit' | 'model';
  node?: string;
};

export function runIssue(failure: RunFailure, workflow: Workflow): Issue {
  const node = failure.nodeId && workflow[failure.nodeId] ? failure.nodeId : undefined;
  switch (failure.kind) {
    case 'uncertain':
      return {
        title: 'Submission not confirmed',
        detail: 'We’ll keep checking. Don’t send again.',
        label: 'Check queue',
        action: 'queue',
      };
    case 'save':
      return {
        title: 'Some outputs are still missing',
        detail: 'Saved files are safe. We’ll keep checking.',
        label: 'Retry download',
        action: 'download',
      };
  }
  if (failure.repair === 'checkpoint' && node && typeof workflow[node].inputs.ckpt_name === 'string')
    return {
      title: 'Model not found',
      detail: 'Select an installed checkpoint.',
      label: 'Choose model',
      action: 'model',
      node,
    };
  if (failure.repair === 'size') {
    const canvas = memoryCanvas(workflow, node);
    return {
      title: 'Not enough memory',
      detail: 'Try a smaller canvas to use less memory.',
      label: canvas ? 'Adjust size' : 'Check nodes',
      action: canvas ? 'edit' : 'nodes',
      node: canvas,
    };
  }
  if (failure.repair === 'outputs')
    return {
      title: 'No outputs',
      detail: 'Check which nodes save your results.',
      label: 'Check outputs',
      action: 'nodes',
    };
  if (failure.repair === 'sampler' && node)
    return {
      title: 'Sampler unavailable',
      detail: 'An input in this sampler isn’t supported.',
      label: 'Review sampler',
      action: 'edit',
      node,
    };
  if (failure.retryable)
    return {
      title: 'Couldn’t finish the run',
      detail: 'Use the settings and seeds from this attempt.',
      label: 'Retry',
      action: 'retry',
    };
  return {
    title: 'Server rejected this run',
    detail: failure.message,
    label: node ? 'Review node' : 'Check nodes',
    action: node ? 'edit' : 'nodes',
    node,
  };
}
