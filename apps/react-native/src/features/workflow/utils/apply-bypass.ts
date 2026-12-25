import type { NodeIO } from '@/services/node-schema';
import type { Node, Workflow } from '../types';
import { compareNodeIds, coveredBy, prefixChain } from './node-tree';

/**
 * Bypass on the phone, as ComfyUI's frontend does it when it builds a prompt: a bypassed node is
 * dropped, and each link out of it is rewired to one of its own inputs: the input in the same slot
 * if its type matches, else its first input of that type. A bypassed subgraph acts as one node:
 * links entering `12:*` from outside are its inputs, links leaving it its outputs. When nothing
 * matches, the consumer loses the link, and the result says so.
 */

export type Link = [string, number];

export const isLink = (value: unknown): value is Link =>
  Array.isArray(value) && value.length === 2 && typeof value[0] === 'string' && typeof value[1] === 'number';

/** A link a bypass had to cut, because nothing of its type passes through. */
export interface DroppedLink {
  /** The node that lost an input. */
  consumer: string;
  input: string;
  /** A required input makes the server refuse the prompt; an optional one only changes the result. */
  required: boolean;
  /** The type the input wanted, `*` when unknown. */
  type: string;
  /** The bypassed node id or subgraph prefix where nothing matched. */
  bypass: string;
}

/** One output of a bypassed unit and what replaces it (`null`: nothing matches). */
export interface PassThrough {
  type: string;
  from: Link | null;
}

/** One input of a bypassed unit: what feeds it. */
export interface BypassInput {
  type: string;
  from: Link;
}

export interface BypassResult {
  prompt: Workflow;
  dropped: DroppedLink[];
  /** By bypass key: each output something used, and what it was replaced by. */
  passes: Record<string, PassThrough[]>;
  /** Node ids left out of the prompt. */
  removed: Set<string>;
}

export type IOLookup = (node: Node) => NodeIO | undefined;

/** Union types (`IMAGE,MASK`) match on any shared member; `*` matches anything. */
export function typesMatch(a: string, b: string): boolean {
  if (a === '*' || b === '*') return true;
  const left = a.split(',').map((part) => part.trim());
  return b.split(',').some((part) => left.includes(part.trim()));
}

interface Candidate {
  type: string;
  /** Unset for an unconnected slot, which keeps its index so "the same slot" stays the same. */
  value?: Link;
}

interface Unit {
  key: string;
  /** Inputs that could pass through, in slot order; `sockets` is how many lead before the widgets. */
  inputs: Candidate[];
  sockets: number;
  /** For a node, its schema outputs; for a subgraph, the links leaving it, in first-use order. */
  outputType: (link: Link) => { type: string; index: number } | undefined;
}

function nodeUnit(key: string, node: Node, io: NodeIO | undefined): Unit {
  const ordered = io
    ? [...io.inputs.filter((input) => !input.widget), ...io.inputs.filter((input) => input.widget)]
    : [];
  const inputs = ordered.map((input): Candidate => {
    const value = node.inputs?.[input.name];
    return { type: input.type, value: isLink(value) ? value : undefined };
  });
  const sockets = ordered.filter((input) => !input.widget).length;
  return {
    key,
    inputs,
    sockets,
    outputType: ([, slot]) => {
      const type = io?.outputs[slot];
      return type === undefined ? undefined : { type, index: slot };
    },
  };
}

function subgraphUnit(key: string, prompt: Workflow, io: IOLookup): Unit {
  const ids = Object.keys(prompt).sort(compareNodeIds);
  const inside = ids.filter((id) => coveredBy(id, key));
  const entering = new Map<string, Candidate>();
  for (const id of inside) {
    const node = prompt[id];
    const types = new Map((io(node)?.inputs ?? []).map((input) => [input.name, input.type]));
    for (const [name, value] of Object.entries(node.inputs ?? {})) {
      if (!isLink(value) || coveredBy(value[0], key)) continue;
      const source = prompt[value[0]];
      const type = types.get(name) ?? (source ? io(source)?.outputs[value[1]] : undefined) ?? '*';
      const tag = `${value[0]}:${value[1]}`;
      if (!entering.has(tag)) entering.set(tag, { type, value });
    }
  }
  const leaving: string[] = [];
  for (const id of ids) {
    if (coveredBy(id, key)) continue;
    for (const value of Object.values(prompt[id].inputs ?? {})) {
      if (!isLink(value) || !coveredBy(value[0], key)) continue;
      const tag = `${value[0]}:${value[1]}`;
      if (!leaving.includes(tag)) leaving.push(tag);
    }
  }
  const inputs = [...entering.values()];
  return {
    key,
    inputs,
    sockets: inputs.length,
    outputType: ([source, slot]) => {
      const node = prompt[source];
      const type = node ? io(node)?.outputs[slot] : undefined;
      const index = leaving.indexOf(`${source}:${slot}`);
      return type === undefined || index < 0 ? undefined : { type, index };
    },
  };
}

/** The input that takes an output's place: the same slot when its type fits, else the first that does. */
function pick(unit: Unit, type: string, index: number): Link | undefined {
  const same = index < unit.sockets ? unit.inputs[index] : undefined;
  if (same?.value && typesMatch(type, same.type)) return same.value;
  return unit.inputs.find((input) => input.value && typesMatch(type, input.type))?.value;
}

/** The keys that cover something in the prompt, outermost first. */
function activeKeys(prompt: Workflow, bypassed: string[]) {
  const ids = Object.keys(prompt);
  return [...new Set(bypassed)]
    .filter((key) => ids.some((id) => coveredBy(id, key)))
    .sort((a, b) => a.split(':').length - b.split(':').length);
}

export function applyBypass(prompt: Workflow, bypassed: string[], io: IOLookup): BypassResult {
  const keys = activeKeys(prompt, bypassed);
  const unitOf = new Map<string, string>();
  for (const id of Object.keys(prompt)) {
    const key = [...prefixChain(id), id].find((candidate) => keys.includes(candidate));
    if (key) unitOf.set(id, key);
  }
  const removed = new Set(unitOf.keys());
  if (removed.size === 0) return { prompt, dropped: [], passes: {}, removed };

  const units = new Map<string, Unit>();
  const unit = (key: string) => {
    let found = units.get(key);
    if (!found) {
      found = prompt[key] ? nodeUnit(key, prompt[key], io(prompt[key])) : subgraphUnit(key, prompt, io);
      units.set(key, found);
    }
    return found;
  };

  const passes: Record<string, Map<string, PassThrough>> = {};
  const record = (key: string, link: Link, pass: PassThrough) => {
    (passes[key] ??= new Map()).set(`${link[0]}:${link[1]}`, pass);
  };

  /** Follow a link out of removed nodes to what replaces it, or the unit where nothing matched. */
  const resolve = (link: Link, seen: Set<string>): { link: Link } | { fail: string; type: string } => {
    const key = unitOf.get(link[0]);
    if (!key) return { link };
    const current = unit(key);
    const output = current.outputType(link);
    const tag = `${key}|${link[0]}:${link[1]}`;
    if (!output || seen.has(tag)) {
      record(key, link, { type: output?.type ?? '*', from: null });
      return { fail: key, type: output?.type ?? '*' };
    }
    const next = pick(current, output.type, output.index);
    if (!next) {
      record(key, link, { type: output.type, from: null });
      return { fail: key, type: output.type };
    }
    const result = resolve(next, new Set(seen).add(tag));
    record(key, link, { type: output.type, from: 'link' in result ? result.link : null });
    return result;
  };

  const dropped: DroppedLink[] = [];
  const out: Workflow = {};
  for (const [id, node] of Object.entries(prompt)) {
    if (removed.has(id)) continue;
    let inputs: Node['inputs'] | undefined;
    for (const [name, value] of Object.entries(node.inputs ?? {})) {
      if (!isLink(value) || !removed.has(value[0])) continue;
      inputs ??= { ...node.inputs };
      const result = resolve(value, new Set());
      if ('link' in result) {
        inputs[name] = result.link;
        continue;
      }
      delete inputs[name];
      const spec = io(node)?.inputs.find((input) => input.name === name);
      dropped.push({
        consumer: id,
        input: name,
        required: spec?.required ?? true,
        type: result.type,
        bypass: result.fail,
      });
    }
    out[id] = inputs ? { ...node, inputs } : node;
  }

  return {
    prompt: out,
    dropped,
    passes: Object.fromEntries(Object.entries(passes).map(([key, map]) => [key, [...map.values()]])),
    removed,
  };
}

/** What feeds a bypass unit from outside: a node's linked inputs, or the links entering a subgraph. */
export function bypassInputs(prompt: Workflow, key: string, io: IOLookup): BypassInput[] {
  const found = prompt[key] ? nodeUnit(key, prompt[key], io(prompt[key])) : subgraphUnit(key, prompt, io);
  return found.inputs.flatMap((input) => (input.value ? [{ type: input.type, from: input.value }] : []));
}

/** What bypassing `key` on top of `bypassed` would do: what passes through, and which links break. */
export function previewBypass(prompt: Workflow, bypassed: string[], key: string, io: IOLookup) {
  const result = applyBypass(prompt, [...bypassed.filter((entry) => entry !== key), key], io);
  return {
    passes: result.passes[key] ?? [],
    dropped: result.dropped.filter((link) => link.bypass === key),
    inputs: bypassInputs(prompt, key, io),
  };
}
