import { getNodeSchemas } from '@/services/node-schema';
import { getNodeDisplay, useNodeRead } from '../stores/node-display-store';
import { seedModes, useSeedModeStore } from '../stores/seed-mode-store';
import { editorGraph, fixedSeedSource } from '../stores/editor-graph';
import { useWorkflowStore } from '../stores/workflow-store';
import type { Workflow } from '../types';
import { generateRandomSeed } from '../utils/random-seed';
import { checkRunPrompt, missingSources, runRefusal, withoutUiOnlyNodes } from '../utils/run-prompt';
import { nextRandomSeeds } from '../utils/seed-control';

/**
 * The prompt to queue for a workflow on this phone: its bypasses applied with the server's node
 * types, and the reason to refuse when a bypass would leave the server an invalid prompt. UI-only
 * nodes (notes) are left out, as ComfyUI's own API export does.
 */
export async function prepareRunPrompt(
  serverId: string,
  workflowId: string,
  source: Workflow,
): Promise<{ prompt: Workflow; refusal: { title: string; message: string } | null }> {
  const workflow = withoutUiOnlyNodes(source);
  // The assistant can submit without opening Run. Never silently ignore a stored bypass.
  if (useNodeRead.getState() !== 'ready')
    return {
      prompt: workflow,
      refusal: {
        title: "Can't queue this run",
        message: 'Node settings are unavailable. Retry before running this workflow.',
      },
    };
  const display = getNodeDisplay(workflowId);
  if (display.bypassed.length === 0 && !missingSources(workflow).length) return { prompt: workflow, refusal: null };
  const schemas = await getNodeSchemas(
    serverId,
    Object.values(workflow).map((node) => node.class_type),
  );
  const schema = (classType: string) => schemas[classType];
  const check = checkRunPrompt(workflow, display, schema);
  return { prompt: check.prompt, refusal: runRefusal(check, workflow, schema) };
}

/**
 * Before a run: every Random seed in the stored workflow gets a new value, in one commit, whether or not
 * its card is mounted.
 */
export function applyRandomSeeds(workflowId: string, random: () => number = generateRandomSeed) {
  const store = useWorkflowStore.getState();
  const fixed = fixedSeedSource(workflowId);
  const graph = editorGraph(workflowId);
  if (!graph) return;
  const updates = nextRandomSeeds(
    graph,
    seedModes(workflowId),
    random,
    fixed,
    useSeedModeStore.getState().limits[workflowId],
  );
  if (updates.length) store.updateNodeInputs(workflowId, updates);
}
