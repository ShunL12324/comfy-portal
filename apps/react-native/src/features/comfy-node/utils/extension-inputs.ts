import { isLink } from '@/features/workflow/utils/apply-bypass';
import type { Node } from '@/features/workflow/types';
import { sensitiveInput } from '@/features/workflow/utils/sensitive-input';
import { resolveInputSpec, type NodeSchema } from '@/services/node-schema';
import type { SchemaFieldDef } from './schema-fields';
import { parameterLabel, type FieldSpec } from './schema-inputs';

const pairs: Record<string, string> = { width: 'height', x: 'y', offset_x: 'offset_y', x_offset: 'y_offset' };
const folders: Record<string, string> = {
  ckpt_name: 'checkpoints',
  checkpoint_name: 'checkpoints',
  lora_name: 'loras',
  vae_name: 'vae',
  unet_name: 'diffusion_models',
  clip_name: 'text_encoders',
  upscale_model: 'upscale_models',
};

function infer(value: unknown): FieldSpec | undefined {
  if (typeof value === 'number' && Number.isFinite(value))
    return Number.isInteger(value) ? { kind: 'int' } : { kind: 'float', step: 0.01 };
  if (typeof value === 'boolean') return { kind: 'boolean' };
  if (typeof value === 'string') return { kind: 'string', multiline: value.includes('\n') || value.length > 140 };
}

/** Build fields from this graph's inputs only. A schema is not authority to create new inputs or disclose structures. */
export function extensionInputs(node: Node, schema: NodeSchema | null) {
  const { inputs } = node;
  const fields: SchemaFieldDef[] = [];
  const readOnly: string[] = [];
  for (const [inputKey, value] of Object.entries(inputs)) {
    if (value === undefined || isLink(value)) continue;
    const spec = resolveInputSpec(schema, inputKey, inputs);
    if (spec?.kind === 'link' || spec?.hidden) continue;
    const hidden = sensitiveInput.test(inputKey);
    const fallback = hidden ? ({ kind: 'string', multiline: false } as const) : (spec ?? infer(value));
    const title = parameterLabel(inputKey, spec);
    if (!fallback || (typeof value === 'object' && value !== null) || (hidden && typeof value !== 'string')) {
      readOnly.push(title);
      continue;
    }
    fields.push({
      title,
      inputKey,
      fallback,
      secure: hidden,
      modelFolders: fallback.kind === 'combo' && Object.hasOwn(folders, inputKey) ? folders[inputKey] : undefined,
      hint:
        fallback.kind === 'combo' && typeof value === 'string' && !!value && !fallback.options.includes(value)
          ? 'Current value is not in the server list.'
          : undefined,
    });
  }
  const paired = new Set<string>();
  for (const field of fields) {
    const { inputKey, fallback } = field;
    if (!Object.hasOwn(pairs, inputKey) || (fallback.kind !== 'int' && fallback.kind !== 'float')) continue;
    const partner = fields.find((side) => side.inputKey === pairs[inputKey]);
    if (!partner || partner.fallback.kind !== fallback.kind || partner.fallback.advanced !== fallback.advanced)
      continue;
    if (typeof inputs[inputKey] !== 'number' || typeof inputs[partner.inputKey] !== 'number') continue;
    field.pairedWith = {
      inputKey: partner.inputKey,
      title: partner.title,
      rowTitle: field.title + ' × ' + partner.title,
      swappable: true,
    };
    paired.add(partner.inputKey);
  }
  return { fields: fields.filter((f) => !paired.has(f.inputKey)), readOnly };
}
