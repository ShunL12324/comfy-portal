import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import PowerLoraRows from '../rgthree/power-lora-rows';

/** How the stack patches H3's quantized and pruned weights: expert settings, so Advanced. */
const PATCH: SchemaFieldDef[] = [
  { inputKey: 'apply_patch', title: 'Apply patch', fallback: { kind: 'boolean' } },
  {
    inputKey: 'patch_strength',
    title: 'Patch strength',
    fallback: { kind: 'float', min: 0, max: 1, step: 0.01 },
    visible: (inputs) => inputs.apply_patch === true,
  },
];
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'quantized_layers',
    title: 'Quantized layers',
    fallback: { kind: 'combo', options: ['auto', 'branch', 'merge'], default: 'auto' },
    labels: { auto: 'Auto', branch: 'Branch', merge: 'Merge' },
    hint: 'Merge is the stock behaviour and destroys LoRAs on w4a8 and int4 weights.',
    advanced: true,
  },
  {
    inputKey: 'adaln_port',
    title: 'adaLN port',
    fallback: { kind: 'combo', options: ['auto', 'strip', 'off'], default: 'auto' },
    labels: { auto: 'Auto', strip: 'Strip', off: 'Off' },
    advanced: true,
  },
];

/**
 * MiniMax H3 Power LoRA Stack: rgthree-style LoRA rows (`lora_<n>`), with the
 * stack's patching settings under Advanced.
 */
export default function H3PowerLoraStack(props: NodeEditorProps) {
  const fields = props.node.inputs.apply_patch === undefined ? FIELDS : [...PATCH, ...FIELDS];
  return <SchemaNode {...props} fields={fields} header={() => <PowerLoraRows {...props} />} />;
}
