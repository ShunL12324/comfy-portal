import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { buildServerUrl, fetchWithAuth } from './network';

/**
 * Reads node definitions from a ComfyUI server's `/object_info`.
 *
 * The app otherwise hardcodes every enum, range and default, which silently
 * goes stale as ComfyUI and its extensions release. The server already knows
 * the truth for the nodes *it* has installed — including which model files
 * exist — so for anything we don't hand-render, ask it instead of guessing.
 */

/** Raw input spec: `[type, options]`, where combos have two legal spellings. */
export type RawInputSpec = [unknown, Record<string, any> | undefined];

export interface RawNodeSchema {
  input?: {
    required?: Record<string, RawInputSpec>;
    optional?: Record<string, RawInputSpec>;
  };
  display_name?: string;
  description?: string;
  /** Output socket types, by slot. */
  output?: unknown[];
  output_node?: boolean;
}

/** Presentation hints every widget can carry. */
interface WidgetMeta {
  hidden?: boolean;
  tooltip?: string;
  /** The node's own label for the input, when it differs from the key. */
  label?: string;
  /** The desktop UI tucks these behind its "advanced" toggle. */
  advanced?: boolean;
}

/** A widget we know how to render, normalised across both combo spellings. */
export type WidgetSpec =
  | (WidgetMeta & {
      kind: 'combo';
      custom?: boolean;
      options: string[];
      default?: unknown;
      /**
       * Dynamic combos (`COMFY_DYNAMICCOMBO_V3`) swap in extra inputs per
       * option. The workflow stores them as `<combo>.<child>` keys, e.g.
       * `mode.crop_scale`; see `resolveInputSpec`.
       */
      children?: Record<string, Record<string, WidgetSpec>>;
      /**
       * Extra inputs each option brings, stored as plain top-level keys.
       * VideoHelperSuite's Video Combine declares its per-format widgets
       * (`crf`, `pix_fmt`, `bitrate`, ...) this way, under `format`'s
       * `formats` option; see `resolveInputSpec`.
       */
      widgets?: Record<string, Record<string, WidgetSpec>>;
    })
  | (WidgetMeta & {
      kind: 'int' | 'float';
      min?: number;
      max?: number;
      step?: number;
      default?: number;
      /** `color`: an INT that holds a 0xRRGGBB colour (core Empty Image). */
      display?: 'color';
    })
  | (WidgetMeta & {
      kind: 'boolean';
      default?: boolean;
      /** The two states' names (`label_on` / `label_off`), when the node gives them. */
      labelOn?: string;
      labelOff?: string;
    })
  | (WidgetMeta & { kind: 'string'; multiline: boolean; default?: string })
  /** A typed socket (IMAGE, MODEL, ...) — wired, never a widget. */
  | { kind: 'link' };

/** One input socket or widget, with its ComfyUI type (`MODEL`, `INT`, `COMBO`, `*`). */
export interface NodeInputIO {
  name: string;
  type: string;
  required: boolean;
  /** A value edited in place (INT, FLOAT, STRING, BOOLEAN, COMBO) rather than a socket. */
  widget: boolean;
}

/**
 * How a node connects: its inputs in slot order (required, then optional) and its output types.
 * Bypassing reads this to choose which input passes through to each output.
 */
export interface NodeIO {
  inputs: NodeInputIO[];
  outputs: string[];
  outputNode: boolean;
  displayName?: string;
}

export interface NodeSchema {
  inputs: Record<string, WidgetSpec>;
  description?: string;
  io?: NodeIO;
}

const SCALAR_TYPES = new Set(['INT', 'FLOAT', 'BOOLEAN', 'STRING']);

export function normalizeInputSpec(spec: RawInputSpec): WidgetSpec {
  const [type, rawOptions] = Array.isArray(spec) ? spec : [undefined, undefined];
  const options = rawOptions ?? {};
  const meta: WidgetMeta = {
    hidden: options.hidden === true,
    tooltip: typeof options.tooltip === 'string' ? options.tooltip : undefined,
    label: typeof options.display_name === 'string' ? options.display_name : undefined,
    advanced: options.advanced === true ? true : undefined,
  };

  // Legacy combo: the option list *is* the type slot.
  if (Array.isArray(type)) {
    const widgets = normalizeOptionWidgets(options.formats);
    return {
      kind: 'combo',
      options: type.map(String),
      default: options.default,
      ...meta,
      ...(options.custom === true && { custom: true }),
      ...(widgets && { widgets }),
    };
  }

  if (typeof type !== 'string') return { kind: 'link' };

  if (type === 'COMBO') {
    const list = Array.isArray(options.options) ? options.options.map(String) : [];
    const widgets = normalizeOptionWidgets(options.formats);
    return {
      kind: 'combo',
      options: list,
      default: options.default,
      ...meta,
      ...(options.custom === true && { custom: true }),
      ...(widgets && { widgets }),
    };
  }

  if (type === 'COMFY_DYNAMICCOMBO_V3') {
    const entries: { key?: unknown; inputs?: RawNodeSchema['input'] }[] = Array.isArray(options.options)
      ? options.options
      : [];
    const children: Record<string, Record<string, WidgetSpec>> = {};
    for (const entry of entries) {
      if (typeof entry?.key !== 'string') continue;
      children[entry.key] = normalizeInputs(entry.inputs);
    }
    const keys = Object.keys(children);
    return { kind: 'combo', options: keys, default: options.default ?? keys[0], children, ...meta };
  }

  if (!SCALAR_TYPES.has(type)) return { kind: 'link' };

  if (type === 'BOOLEAN') {
    return {
      kind: 'boolean',
      default: options.default,
      ...meta,
      ...(typeof options.label_on === 'string' && { labelOn: options.label_on }),
      ...(typeof options.label_off === 'string' && { labelOff: options.label_off }),
    };
  }
  if (type === 'STRING') {
    return { kind: 'string', multiline: options.multiline === true, default: options.default, ...meta };
  }
  return {
    kind: type === 'INT' ? 'int' : 'float',
    min: typeof options.min === 'number' ? options.min : undefined,
    max: typeof options.max === 'number' ? options.max : undefined,
    step: typeof options.step === 'number' ? options.step : undefined,
    default: typeof options.default === 'number' ? options.default : undefined,
    ...meta,
    ...(type === 'INT' && options.display === 'color' && { display: 'color' as const }),
  };
}

/**
 * VHS's `formats` map: option -> `[name, type | options, config?, ...]` per
 * widget, the same spec shape as a node input with the name in front. Extra
 * trailing items (ffmpeg argument templates) are VHS's own business.
 */
function normalizeOptionWidgets(raw: unknown): Record<string, Record<string, WidgetSpec>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const widgets: Record<string, Record<string, WidgetSpec>> = {};
  for (const [option, defs] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(defs)) continue;
    const specs: Record<string, WidgetSpec> = {};
    for (const def of defs) {
      if (!Array.isArray(def) || typeof def[0] !== 'string') continue;
      const config = def[2] && typeof def[2] === 'object' && !Array.isArray(def[2]) ? def[2] : undefined;
      specs[def[0]] = normalizeInputSpec([def[1], config]);
    }
    widgets[option] = specs;
  }
  return widgets;
}

function normalizeInputs(input: RawNodeSchema['input']): Record<string, WidgetSpec> {
  const inputs: Record<string, WidgetSpec> = {};
  for (const group of [input?.required, input?.optional]) {
    for (const [name, spec] of Object.entries(group ?? {})) {
      inputs[name] = normalizeInputSpec(spec);
    }
  }
  return inputs;
}

const WIDGET_TYPES = new Set([...SCALAR_TYPES, 'COMBO', 'COMFY_DYNAMICCOMBO_V3']);

function inputType(spec: RawInputSpec): string {
  const type = Array.isArray(spec) ? spec[0] : undefined;
  if (Array.isArray(type)) return 'COMBO';
  return typeof type === 'string' ? type : '*';
}

export function normalizeIO(raw: RawNodeSchema): NodeIO {
  const inputs: NodeInputIO[] = [];
  for (const [group, required] of [
    [raw.input?.required, true],
    [raw.input?.optional, false],
  ] as const) {
    for (const [name, spec] of Object.entries(group ?? {})) {
      const type = inputType(spec);
      inputs.push({ name, type, required, widget: WIDGET_TYPES.has(type) });
    }
  }
  const outputs = Array.isArray(raw.output)
    ? raw.output.map((type) => (Array.isArray(type) ? 'COMBO' : String(type)))
    : [];
  return {
    inputs,
    outputs,
    outputNode: raw.output_node === true,
    displayName: typeof raw.display_name === 'string' ? raw.display_name : undefined,
  };
}

export function normalizeSchema(raw: RawNodeSchema): NodeSchema {
  return { inputs: normalizeInputs(raw.input), description: raw.description, io: normalizeIO(raw) };
}

/**
 * The spec for one workflow input, including a dynamic combo's children and
 * a combo's per-option widgets.
 *
 * `mode.crop_scale` resolves against whichever option `mode` currently holds,
 * since the same child can carry a different range or tooltip per option.
 * Likewise `crf` on Video Combine resolves against the selected `format`.
 */
export function resolveInputSpec(
  schema: NodeSchema | null | undefined,
  key: string,
  inputs: Record<string, unknown>,
): WidgetSpec | undefined {
  if (!schema) return undefined;
  const direct = schema.inputs[key];
  if (direct) return direct;
  const dot = key.indexOf('.');
  if (dot < 0) return optionWidgetSpec(schema, key, inputs);
  const parent = schema.inputs[key.slice(0, dot)];
  if (parent?.kind !== 'combo' || !parent.children) return undefined;
  const selected = inputs[key.slice(0, dot)];
  return typeof selected === 'string' ? parent.children[selected]?.[key.slice(dot + 1)] : undefined;
}

function optionWidgetSpec(schema: NodeSchema, key: string, inputs: Record<string, unknown>): WidgetSpec | undefined {
  for (const [comboKey, spec] of Object.entries(schema.inputs)) {
    if (spec.kind !== 'combo' || !spec.widgets) continue;
    const selected = inputs[comboKey];
    const found = typeof selected === 'string' ? spec.widgets[selected]?.[key] : undefined;
    if (found) return found;
  }
  return undefined;
}

// Resolved and in-flight definitions have the same owner. Dropping a bucket
// detaches all its requests, including their late cleanup, from the new one.
type Definitions = { server: Server; entries: Map<string, Promise<NodeSchema | null>> };
const cache = new Map<string, Definitions>();

/**
 * Fetch one node's definition, per class rather than the whole catalogue —
 * `/object_info` can be megabytes on a server with many custom nodes, while a
 * workflow only ever needs a handful of classes.
 */
export async function getNodeSchema(serverId: string, classType: string): Promise<NodeSchema | null> {
  const connection = () => useServersStore.getState().servers.find((s) => s.id === serverId);
  const server = connection();
  if (!server) {
    cache.delete(serverId);
    return null;
  }
  const saved = cache.get(serverId);
  const owner: Definitions = saved && sameConnection(saved.server, server) ? saved : { server, entries: new Map() };
  cache.set(serverId, owner);
  const current = () => cache.get(serverId) === owner && sameConnection(server, connection());

  const existing = owner.entries.get(classType);
  if (existing) return existing;

  const request = (async () => {
    let path = `/object_info/${encodeURIComponent(classType)}`;
    if (server.token) path += `?token=${encodeURIComponent(server.token)}`;
    const url = await buildServerUrl(server.useSSL, server.host, server.port, path);
    if (!current()) return null;
    const response = await fetchWithAuth(url, server.token);
    if (!current()) return null;
    if (!response.ok) throw new Error(`Failed to load schema for ${classType}`);
    const data = await response.json();
    const raw = data?.[classType];
    return current() && raw ? normalizeSchema(raw) : null;
  })();
  owner.entries.set(classType, request);
  try {
    return await request;
  } catch (error) {
    owner.entries.delete(classType);
    throw error;
  }
}

/**
 * Definitions for every class a workflow uses, keyed by class type. A class the server couldn't
 * describe (offline, not installed) is `null`, as in `getNodeSchema`.
 */
export async function getNodeSchemas(
  serverId: string,
  classTypes: Iterable<string>,
): Promise<Record<string, NodeSchema | null>> {
  const unique = [...new Set(classTypes)];
  const loaded = await Promise.all(unique.map((type) => getNodeSchema(serverId, type).catch(() => null)));
  return Object.fromEntries(unique.map((type, index) => [type, loaded[index]]));
}

// Bumped on every invalidation so mounted consumers can refetch. Without this a
// clear only takes effect on the next mount, and the picker's refresh button —
// pressed precisely because the option list looks wrong — would do nothing
// visible.
let cacheVersion = 0;
const versionListeners = new Set<() => void>();

export function subscribeNodeSchemaCache(listener: () => void) {
  versionListeners.add(listener);
  return () => {
    versionListeners.delete(listener);
  };
}

export function getNodeSchemaCacheVersion() {
  return cacheVersion;
}

/** Forget cached definitions, e.g. after the user restarts a server. */
export function clearNodeSchemaCache(serverId?: string) {
  if (serverId) cache.delete(serverId);
  else cache.clear();
  cacheVersion += 1;
  versionListeners.forEach((listener) => listener());
}
