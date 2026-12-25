import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

type Inputs = NodeEditorProps['node']['inputs'];
/** A stage's settings show while the stage is on (or wired: then it may be). */
const whileOn = (key: string) => (inputs: Inputs) => inputs[key] !== false;

/**
 * Lokken's Video Post Processing: upscale, interpolate, grain and encode,
 * each stage a switch with its settings under it. Encoder and batching
 * details are Advanced.
 */
const FIELDS: SchemaFieldDef[] = [
  { inputKey: 'upscale', title: 'Upscale', fallback: { kind: 'boolean', default: true } },
  {
    inputKey: 'upscale_by',
    title: 'Scale (×)',
    fallback: { kind: 'float', min: 0.01, max: 8, step: 0.01, default: 2 },
    visible: whileOn('upscale'),
  },
  { inputKey: 'interpolate', title: 'Interpolate frames', fallback: { kind: 'boolean', default: true } },
  {
    inputKey: 'original_fps',
    title: 'Source frame rate (fps)',
    fallback: { kind: 'float', min: 0.1, max: 240, step: 0.1, default: 24 },
    visible: whileOn('interpolate'),
  },
  {
    inputKey: 'interpolate_by',
    title: 'Interpolate by (×)',
    fallback: { kind: 'int', min: 2, max: 10, step: 1, default: 2 },
    visible: whileOn('interpolate'),
  },
  { inputKey: 'grain', title: 'Film grain', fallback: { kind: 'boolean', default: true } },
  {
    inputKey: 'grain_intensity',
    title: 'Grain intensity',
    fallback: { kind: 'float', min: 0.001, max: 1, step: 0.001, default: 0.025 },
    visible: whileOn('grain'),
  },
  {
    inputKey: 'saturation_mix',
    title: 'Saturation mix',
    fallback: { kind: 'float', min: 0, max: 1, step: 0.01, default: 0.25 },
  },
  {
    inputKey: 'compress',
    title: 'Compress (H.264)',
    fallback: { kind: 'boolean', default: true },
  },
  {
    inputKey: 'crf',
    title: 'CRF',
    fallback: { kind: 'int', min: 0, max: 51, step: 1, default: 18 },
    hint: 'Lower values keep more detail in a larger file.',
    visible: whileOn('compress'),
  },
  {
    inputKey: 'upscale_method',
    title: 'Upscale method',
    fallback: { kind: 'combo', options: ['lanczos'] },
    labels: { lanczos: 'Lanczos' },
    visible: whileOn('upscale'),
    advanced: true,
  },
  {
    inputKey: 'dual_pass_rife',
    title: 'Dual-pass RIFE',
    fallback: { kind: 'boolean', default: false },
    hint: 'May interpolate better; slower and uses more VRAM.',
    visible: whileOn('interpolate'),
    advanced: true,
  },
  {
    inputKey: 'encoder_preset',
    title: 'Encoder preset',
    fallback: {
      kind: 'combo',
      options: ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium', 'slow', 'slower', 'veryslow'],
    },
    visible: whileOn('compress'),
    advanced: true,
  },
  {
    inputKey: 'h264_profile',
    title: 'H.264 profile',
    fallback: { kind: 'combo', options: ['auto', 'baseline', 'main', 'high'] },
    labels: { auto: 'Auto', baseline: 'Baseline', main: 'Main', high: 'High' },
    visible: whileOn('compress'),
    advanced: true,
  },
  {
    inputKey: 'batching_mode',
    title: 'Frames per batch',
    fallback: { kind: 'combo', options: ['full sequence', 'normal (64)', 'low vram (16)', 'custom'] },
    labels: {
      'full sequence': 'Full sequence',
      'normal (64)': 'Normal (64)',
      'low vram (16)': 'Low VRAM (16)',
      custom: 'Custom',
    },
    advanced: true,
  },
  {
    inputKey: 'custom_batch_size',
    title: 'Custom batch size (frames)',
    fallback: { kind: 'int', min: 1, max: 2147483647, step: 1, default: 16 },
    visible: (inputs) => inputs.batching_mode === 'custom',
    advanced: true,
  },
];

export default function LokkenVideoPostProcessing(props: NodeEditorProps) {
  // Saturation remains a real field even when the film-grain controls are tucked away.
  const fields =
    props.node.inputs.grain === false
      ? FIELDS.map((field) => (field.inputKey === 'saturation_mix' ? { ...field, advanced: true } : field))
      : FIELDS;
  return <SchemaNode {...props} fields={fields} />;
}
