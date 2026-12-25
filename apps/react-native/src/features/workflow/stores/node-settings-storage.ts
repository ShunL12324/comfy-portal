import { getAssetWorkflow, mediaStorage } from '@/features/gallery/stores/media-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';
import type { Workflow } from '../types';
import type { NodeDisplay } from '../utils/node-display';
import { prefixChain } from '../utils/node-tree';
import { isLink } from '../utils/apply-bypass';
import { UI_ONLY_CLASSES } from '../utils/run-prompt';
import { parseWorkflowTemplate } from '../utils/workflow-parser';
import { useLibraryRead } from './library-storage';
import { draftKey, isDraftKey } from './run-draft';
import { useWorkflowStore } from './workflow-store';

export const NODE_SETTINGS_VERSION = 1;
const ids = z.array(z.string());
const entry = z.strictObject({
  bypassed: ids,
  pinnedIds: ids.optional(),
  bypassGroups: z.array(z.strictObject({ members: ids, retained: ids })).optional(),
});
const legacy = entry.extend({ hidden: z.record(z.string(), z.boolean()) });
const current = z.strictObject({ displays: z.record(z.string(), entry) });
// Both builds wrote outer version 0. Only 1007 marked a batch partially converted.
const versionZero = z.union([
  z.strictObject({ displays: z.record(z.string(), legacy) }),
  z.strictObject({ pinVersion: z.literal(1), displays: z.record(z.string(), z.union([entry, legacy])) }),
]);
const file = z.discriminatedUnion('version', [
  z.strictObject({ version: z.literal(0), state: versionZero }),
  z.strictObject({ version: z.literal(NODE_SETTINGS_VERSION), state: current }),
]);

// Build 1003's local defaults. Extension-specific definitions were never on disk.
// A manual show beats a class default, but not an explicitly hidden enclosing group.
const secondary = new Set([
  'VAELoader',
  'CLIPLoader',
  'DualCLIPLoader',
  'TripleCLIPLoader',
  'QuadrupleCLIPLoader',
  'CLIPVisionLoader',
]);
const outputs = new Set(['SaveImage', 'PreviewImage', 'SaveVideo', 'SaveAnimatedWEBP', 'SaveAnimatedPNG']);

// Preserve the former order for untouched libraries even if new imports use different suggestions.
function originalSuggestions(workflow: Workflow): string[] {
  const nodes = Object.values(workflow);
  const selected = [
    nodes.find((node) =>
      /^(LoadImage|MiniMaxLoadImageOptional|LoadVideo|VHS_LoadVideo|LoadAudio)$/.test(node.class_type),
    ),
    nodes.find(
      (node) =>
        /TextEncode|Prompt|StringMultiline/i.test(node.class_type) && !/negative/i.test(node._meta?.title ?? ''),
    ),
    ...nodes
      .filter(
        (node) =>
          /Sampler|RandomNoise/.test(node.class_type) &&
          (typeof node.inputs?.seed === 'number' || typeof node.inputs?.noise_seed === 'number'),
      )
      .slice(0, 2),
    nodes.find((node) => /CheckpointLoader|UNETLoader|DiffusionModelLoader|H3.*Loader/i.test(node.class_type)),
  ];
  const distinct = [...new Set(selected.flatMap((node) => (node ? [node.id] : [])))];
  return distinct.length
    ? distinct.slice(0, 3)
    : nodes
        .filter(
          (node) =>
            !UI_ONLY_CLASSES.has(node.class_type) && Object.values(node.inputs ?? {}).some((value) => !isLink(value)),
        )
        .slice(0, 2)
        .map((node) => node.id);
}

function convert(saved: z.infer<typeof legacy>, graph?: Workflow, inherited?: string[]): NodeDisplay {
  const { hidden, bypassed } = saved;
  const candidates = saved.pinnedIds ?? inherited ?? (graph ? originalSuggestions(graph) : []);
  const pinnedIds = [...new Set(candidates)].filter((id) => {
    if (hidden[id] === true || prefixChain(id).some((key) => hidden[key] === true)) return false;
    // Without a local graph keep the owner's explicit choices and bypasses under
    // their original key. Never infer identity or defaults from another workflow.
    if (!graph) return true;
    if (!Object.hasOwn(graph, id)) return false;
    if (hidden[id] === false) return true;
    const node = graph[id];
    return (
      !secondary.has(node.class_type) &&
      !outputs.has(node.class_type) &&
      Object.values(node.inputs ?? {}).some((value) => !Array.isArray(value))
    );
  });
  return { pinnedIds, bypassed };
}

async function localWorkflows() {
  // The library already hydrates at startup. Unlike onFinishHydration, its phase
  // also settles on a failed read, which must never look like an empty library.
  if (useLibraryRead.getState().workflows === 'reading') {
    await new Promise<void>((resolve) => {
      const stop = useLibraryRead.subscribe(({ workflows }) => {
        if (workflows === 'reading') return;
        stop();
        resolve();
      });
    });
  }
  if (useLibraryRead.getState().workflows !== 'ready') throw new Error('Workflow library unavailable');
  return useWorkflowStore.getState().workflow;
}

async function upgrade(saved: z.infer<typeof versionZero>) {
  const records = await localWorkflows();
  const bindings = new Map(records.map((record) => [record.id, record]));
  const displays: Record<string, NodeDisplay> = {};
  const entries = new Map(Object.entries(saved.displays));
  if (!('pinVersion' in saved)) {
    // 1003 never wrote untouched defaults. 1007 already materialized these when
    // it set its batch marker; missing keys after that are newer imports.
    for (const { id } of records) {
      if (!entries.has(id)) entries.set(id, { hidden: {}, bypassed: [] });
    }
  }

  // Only old drafts need the saved work's own snapshot. A changed binding is not
  // a substitute. No gallery lookup is needed for a current file or normal pins.
  const drafts = new Map<string, z.infer<typeof legacy>>();
  for (const [key, value] of entries) {
    if (!('hidden' in value)) displays[key] = value;
    else if (isDraftKey(key)) drafts.set(key, value);
    else displays[key] = convert(value, bindings.get(key)?.data);
  }
  if (drafts.size) {
    const index = await mediaStorage.getItem('cp-media-v2');
    if (index && (!Array.isArray(index.state?.assets) || ![0, 1].includes(index.version ?? 0)))
      throw new Error('Unrecognized saved works index');
    for (const asset of index?.state.assets ?? []) {
      const key = draftKey(asset.serverId, asset.workflowId, asset.id);
      const draft = drafts.get(key);
      if (!draft) continue;
      const snapshot = await getAssetWorkflow(asset);
      if (snapshot) {
        const owner = bindings.get(asset.workflowId);
        const inherited = owner?.serverId === asset.serverId ? entries.get(asset.workflowId)?.pinnedIds : undefined;
        displays[key] = convert(draft, parseWorkflowTemplate(snapshot), inherited);
        drafts.delete(key);
      }
    }
    for (const [key, draft] of drafts) displays[key] = convert(draft);
  }
  return { displays };
}

/** Zustand's migrate publishes before its write settles. Upgrade inside the read
 * instead, returning only the committed envelope to the store. A new installation
 * also records its version, so later imports never go through the old defaults. */
export async function readNodeSettings(name: string) {
  const raw = await AsyncStorage.getItem(name);
  const stored = raw === null ? null : file.parse(JSON.parse(raw));
  if (stored?.version === NODE_SETTINGS_VERSION) return stored;
  const state = await upgrade(stored?.state ?? { displays: {} });
  const committed = { version: NODE_SETTINGS_VERSION, state };
  await AsyncStorage.setItem(name, JSON.stringify(committed));
  return committed;
}
