import type { Workflow } from '@/features/workflow/types';
import { splitModelPath } from '@/utils/format';
import type { EnvironmentModel, EnvironmentWorkflow } from '../types';

/**
 * What an environment's graphs load, read from their inputs: which files each workflow names, which of them
 * the environment downloads, and which workflows use a model or an extension. Pure, so the details sheets
 * and Jest agree.
 */

/** Model file extensions ComfyUI loaders take; an input naming one of these is a file the graph loads. */
const MODEL_FILE = /\.(safetensors|sft|gguf|ckpt|pt|pth|bin|onnx)$/i;

/** The name an environment model lands under: its filename, else the last segment of its URL. */
export function environmentModelFile(model: EnvironmentModel): string {
  if (model.filename) return splitModelPath(model.filename).base;
  try {
    return splitModelPath(new URL(model.url).pathname).base;
  } catch {
    return splitModelPath(model.url).base;
  }
}

/** Whether a loader's input names this file, bare or under a subfolder (`SDXL/name`, `SDXL\name`). */
function namesFile(value: string, file: string): boolean {
  return splitModelPath(value).base === file;
}

/** One file a graph loads: the input's value, and the node that loads it. */
export interface GraphFile {
  file: string;
  nodeId: string;
  classType: string;
  nodeTitle: string;
}

/** The files a graph's inputs name, once each, in node order. */
export function graphFiles(workflow: Workflow): GraphFile[] {
  const seen = new Set<string>();
  const files: GraphFile[] = [];
  const ids = Object.keys(workflow).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  for (const nodeId of ids) {
    const node = workflow[nodeId];
    if (!node || typeof node !== 'object') continue;
    for (const value of Object.values(node.inputs ?? {})) {
      if (typeof value !== 'string' || !MODEL_FILE.test(value.trim())) continue;
      const file = value.trim();
      if (seen.has(file)) continue;
      seen.add(file);
      files.push({ file, nodeId, classType: node.class_type, nodeTitle: node._meta?.title || node.class_type });
    }
  }
  return files;
}

/** A file a graph loads, and whether this environment downloads it. */
export interface WorkflowLoad extends GraphFile {
  inEnvironment: boolean;
  ambiguous?: boolean;
}

export function workflowLoads(workflow: Workflow, models: EnvironmentModel[]): WorkflowLoad[] {
  const counts = new Map<string, number>();
  for (const model of models) {
    const file = environmentModelFile(model);
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  return graphFiles(workflow).map((load) => {
    const matches = counts.get(splitModelPath(load.file).base) ?? 0;
    return { ...load, inEnvironment: matches > 0, ...(matches > 1 && { ambiguous: true }) };
  });
}

/** A workflow that loads a model, and the node that does. */
export interface ModelUse {
  workflow: string;
  nodeId: string;
  nodeTitle: string;
}

/** This environment's workflows whose inputs name the model's file. */
export function workflowsUsingModel(workflows: EnvironmentWorkflow[], model: EnvironmentModel): ModelUse[] {
  const file = environmentModelFile(model);
  const uses: ModelUse[] = [];
  for (const workflow of workflows) {
    const load = graphFiles(workflow.data).find((item) => namesFile(item.file, file));
    if (load) uses.push({ workflow: workflow.name, nodeId: load.nodeId, nodeTitle: load.nodeTitle });
  }
  return uses;
}

/** A workflow that uses an extension's nodes, and which of its nodes they are. */
export interface ExtensionUse {
  workflow: string;
  nodeIds: string[];
}

/** This environment's workflows that contain any of the extension's node classes. */
export function workflowsUsingClasses(workflows: EnvironmentWorkflow[], classes: Set<string>): ExtensionUse[] {
  return workflows
    .map((workflow) => ({
      workflow: workflow.name,
      nodeIds: Object.entries(workflow.data)
        .filter(([, node]) => node && classes.has(node.class_type))
        .map(([id]) => id)
        .sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)),
    }))
    .filter((use) => use.nodeIds.length > 0);
}

/** A GitHub extension URL's parts: `owner`, the repo name, and the folder it clones into. */
export function extensionRepo(url: string): { owner: string; name: string; folder: string } {
  let segments: string[] = [];
  try {
    segments = new URL(url).pathname.split('/').filter(Boolean);
  } catch {
    segments = url.split('/').filter(Boolean);
  }
  const name = (segments[segments.length - 1] ?? url).replace(/\.git$/, '');
  const owner = segments.length >= 2 ? segments[segments.length - 2] : '';
  return { owner, name, folder: `custom_nodes/${name}` };
}
