import type { Node } from '@/features/workflow/types';
import { NodeSchema, RawNodeSchema, normalizeInputSpec, normalizeSchema } from '@/services/node-schema';
import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * The `/object_info` definitions of the 83 node classes in six real workflows
 * (an RTX PRO 6000 server with KJNodes, VideoHelperSuite, rgthree and the
 * MiniMax H3 tools), with every file list replaced by fake names.
 */
export const RTX_SCHEMAS: Record<string, RawNodeSchema> = JSON.parse(
  readFileSync(join(__dirname, 'rtx-node-schemas.json'), 'utf8'),
);

export const RTX_CLASSES = Object.keys(RTX_SCHEMAS).sort();

export function rtxSchema(classType: string): NodeSchema {
  const raw = RTX_SCHEMAS[classType];
  if (!raw) throw new Error(`No fixture schema for ${classType}`);
  return normalizeSchema(raw);
}

/**
 * A node as an API-format workflow carries it: every widget at its default
 * (a dynamic combo's children too, as `<combo>.<child>`), every required
 * socket wired to node 1. Optional sockets stay unwired, as they usually are.
 */
export function fakeNode(classType: string, overrides: Node['inputs'] = {}, id = '7'): Node {
  const raw = RTX_SCHEMAS[classType];
  if (!raw) throw new Error(`No fixture schema for ${classType}`);
  const inputs: Node['inputs'] = {};
  for (const [group, required] of [
    [raw.input?.required, true],
    [raw.input?.optional, false],
  ] as const) {
    for (const [key, rawSpec] of Object.entries(group ?? {})) {
      const spec = normalizeInputSpec(rawSpec);
      if (spec.kind === 'link') {
        if (required) inputs[key] = ['1', 0];
        continue;
      }
      if (spec.hidden) continue;
      inputs[key] = initialValue(spec);
      if (spec.kind === 'combo' && spec.children && typeof inputs[key] === 'string') {
        for (const [child, childSpec] of Object.entries(spec.children[inputs[key] as string] ?? {})) {
          if (childSpec.kind !== 'link') inputs[`${key}.${child}`] = initialValue(childSpec);
        }
      }
    }
  }
  return { id, class_type: classType, inputs: { ...inputs, ...overrides }, _meta: { title: classType } };
}

function initialValue(spec: Exclude<ReturnType<typeof normalizeInputSpec>, { kind: 'link' }>): unknown {
  if (spec.default !== undefined) return spec.default;
  switch (spec.kind) {
    case 'combo':
      return spec.options[0] ?? '';
    case 'boolean':
      return false;
    case 'string':
      return '';
    default:
      return Math.max(spec.min ?? 0, Math.min(spec.max ?? 0, 0));
  }
}
