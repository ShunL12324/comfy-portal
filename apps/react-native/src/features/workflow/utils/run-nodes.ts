import type { Node, Workflow } from '../types';
import { isLink } from './apply-bypass';
import { itemMatches, type DisplayContext } from './node-display';
import { type TreeItem } from './node-tree';
import { UI_ONLY_CLASSES } from './run-prompt';

/** The API graph usually has no canvas geometry. Prefer explicit group names, then group by purpose. */
export function runGroup(item: TreeItem): string {
  if (item.kind === 'subgraph') return 'Subgraphs';
  const { class_type: type, _meta: meta } = item.node;
  for (const field of [meta?.group_title, meta?.group]) {
    if (typeof field === 'string' && field.trim()) return field.trim();
  }
  const phase = /\b(high|low)[ _-]?noise\b/i.exec(meta?.title ?? '');
  if (phase) return phase[1].toLowerCase() === 'high' ? 'High noise' : 'Low noise';
  if (/Save|Preview|VideoCombine|Output/i.test(type)) return 'Outputs';
  if (/Load(Image|Audio|Video)|Empty(Image|Latent|SD3Latent)|Resolution/i.test(type)) return 'Inputs & size';
  if (/Loader|LoRA|Checkpoint|LoadModel/i.test(type)) return 'Models';
  if (/TextEncode|Prompt|String|Conditioning|Guider/i.test(type)) return 'Prompts & guidance';
  if (/Sampler|Scheduler|Seed|Noise|Sigma|Sampling/i.test(type)) return 'Sampling';
  if (/Video|Image|Frame|Blend|Mask|Crop|Upscale|VAE|Latent/i.test(type)) return 'Processing';
  return 'Other nodes';
}

export function groupRunItems(items: readonly TreeItem[]) {
  const groups = new Map<string, TreeItem[]>();
  for (const item of items) {
    const group = runGroup(item);
    const entries = groups.get(group);
    if (entries) entries.push(item);
    else groups.set(group, [item]);
  }
  return Array.from(groups, ([name, entries]) => ({ name, items: entries }));
}

/** Only until someone chooses their own pins. Never writes to the prompt or modifies the tree order. */
export function initialPins(workflow: Workflow): string[] {
  const nodes = Object.values(workflow);
  const prompt = nodes.find(
    (n) => /TextEncode|Prompt|StringMultiline/i.test(n.class_type) && !/negative/i.test(n._meta?.title ?? ''),
  );
  const samples = nodes
    .filter(
      (n) =>
        /Sampler/.test(n.class_type) &&
        (typeof n.inputs?.seed === 'number' || typeof n.inputs?.noise_seed === 'number'),
    )
    .slice(0, 2);
  const media = nodes.find((n) =>
    /^(LoadImage|MiniMaxLoadImageOptional|LoadVideo|VHS_LoadVideo|LoadAudio)$/.test(n.class_type),
  );
  const model = nodes.find((n) => /CheckpointLoader|UNETLoader|DiffusionModelLoader|H3.*Loader/i.test(n.class_type));
  const choices = samples.length
    ? [prompt, ...samples]
    : [media, prompt, nodes.find((n) => n.class_type === 'RandomNoise'), model];
  const distinct = [...new Set(choices.flatMap((n) => (n ? [n.id] : [])))];
  if (distinct.length) return distinct.slice(0, 3);
  return nodes
    .filter((n) => !UI_ONLY_CLASSES.has(n.class_type) && Object.values(n.inputs ?? {}).some((value) => !isLink(value)))
    .slice(0, 2)
    .map((n) => n.id);
}

/** Share targets must still be image pickers. A sync can reuse an old ID for a different node. */
export function sharedImageTarget(workflow: Workflow, id?: string): string | undefined {
  const node = id && workflow[id];
  if (!node || !['LoadImage', 'MiniMaxLoadImageOptional'].includes(node.class_type) || isLink(node.inputs?.image))
    return;
  return id;
}

export function runItemMatches(item: TreeItem, ctx: DisplayContext, needle: string) {
  if (itemMatches(item, ctx, needle) || runGroup(item).toLowerCase().includes(needle)) return true;
  if (item.kind !== 'node') return false;
  return Object.keys(item.node.inputs ?? {}).some((key) => {
    const input = key.toLowerCase();
    return input.includes(needle) || input.replaceAll('_', ' ').includes(needle);
  });
}

const fileKeys = [
  'ckpt_name',
  'unet_name',
  'vae_name',
  'lora_name',
  'model_name',
  'clip_name',
  'clip_name1',
  'image',
  'video',
  'audio',
  'upscale_model',
  'model',
  'filename_prefix',
];
/** Never surface a signed URL, local absolute path, data payload or query string,
 * including in a one-line summary where a value would otherwise be abbreviated. */
export function displayedParameter(key: string, value: string) {
  const trimmed = value.trim();
  if (
    /(?:^|[\s("=])(?:[a-z][a-z0-9+.-]*:\/\/|file:|data:[a-z]|[a-z]:[\\/])|^(?:[\\/]|data:)/i.test(trimmed) ||
    /[?&][^\s#&=]+=/.test(trimmed)
  )
    return 'Media reference';
  if (!fileKeys.includes(key)) return value;
  if (/[?#]/.test(trimmed)) return 'Media reference';
  return trimmed.split(/[\\/]/).pop() || 'Media reference';
}

/** A short summary of known controls only. Arbitrary custom inputs can include credentials. */
export function runNodeSummary(node: Node, options?: { random?: boolean; brief?: boolean; title?: string }): string {
  const { class_type: type, inputs = {} } = node;
  if (UI_ONLY_CLASSES.has(type)) return 'Note · kept on this device';
  const parts: string[] = [];
  const seed = inputs.seed ?? inputs.noise_seed;
  if (typeof seed === 'number' && inputs.add_noise !== 'disable')
    parts.push(options?.random ? 'Random' : `Seed ${seed}`);
  if (typeof inputs.steps === 'number') parts.push(`${inputs.steps} steps`);
  if (options?.brief && parts.length) return parts.join(' · ');
  if (typeof inputs.cfg === 'number') parts.push(`CFG ${inputs.cfg}`);
  if (typeof inputs.sampler_name === 'string') parts.push(displayedParameter('sampler', inputs.sampler_name));
  if (typeof inputs.width === 'number' && typeof inputs.height === 'number')
    parts.push(`${inputs.width} × ${inputs.height}`);
  if (typeof inputs.batch_size === 'number' && inputs.batch_size > 1) parts.push(String(inputs.batch_size) + ' images');
  if (parts.length) return parts.join(' · ');
  const filename = fileKeys.find((key) => typeof inputs[key] === 'string' && inputs[key].trim());
  if (filename) {
    const name = displayedParameter(filename, inputs[filename]);
    if (filename !== 'lora_name') return name;
    const stem = name.replace(/\.(safetensors|ckpt)$/i, '');
    if (options?.title?.includes(stem) && typeof inputs.strength_model === 'number') {
      return [
        'Model ' + inputs.strength_model,
        typeof inputs.strength_clip === 'number' && 'CLIP ' + inputs.strength_clip,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    return stem;
  }
  if (typeof inputs.scheduler === 'string') return displayedParameter('scheduler', inputs.scheduler);
  if (typeof inputs.upscale_method === 'string') return displayedParameter('upscale_method', inputs.upscale_method);
  if (!Object.values(inputs).some((x) => x != null && typeof x !== 'object')) return '';
  if (/TextEncode|^PrimitiveStringMultiline$/.test(type)) {
    const prompt = [inputs.text, inputs.text_g, inputs.prompt, inputs.value].find(
      (v) => typeof v === 'string' && v.trim(),
    );
    if (prompt) return displayedParameter('text', prompt).trim().slice(0, 120).replace(/\s+/g, ' ');
  }
  if (typeof inputs.value === 'number' || typeof inputs.value === 'boolean') return String(inputs.value);
  return options?.title ? '' : type || 'Unknown node';
}

// One upstream node can supply several ports. Keep their order and slot identity.
export function inputSources(node: Node) {
  const sources = new Map<string, { input: string; slot: number }[]>();
  for (const [input, value] of Object.entries(node.inputs ?? {})) {
    if (!isLink(value)) continue;
    const ports = sources.get(value[0]) ?? [];
    ports.push({ input, slot: value[1] });
    sources.set(value[0], ports);
  }
  return Array.from(sources, ([source, ports]) => ({ source, ports }));
}
