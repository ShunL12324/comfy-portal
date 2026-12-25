import { FieldSpec } from '@/features/comfy-node/utils/schema-inputs';
import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { useDynamicComboChange } from '../../common/use-dynamic-combo';

/** `mode` is a dynamic combo: each way of sizing brings its own inputs, stored as `mode.<input>`. */
const MODE_CHILDREN: Record<string, Record<string, FieldSpec>> = {
  'scale by multiplier': { scale: { kind: 'float', min: 1, max: 4, step: 0.05, default: 2 } },
  'target dimensions': {
    width: { kind: 'int', min: 64, max: 8192, step: 8, default: 1280 },
    height: { kind: 'int', min: 64, max: 8192, step: 8, default: 704 },
  },
  megapixels: { megapixels: { kind: 'float', min: 0.1, max: 16, step: 0.1, default: 1 } },
};

const UPPER = { cuda: 'CUDA', rocm: 'ROCm', cpu: 'CPU', fp32: 'FP32', fp16: 'FP16', bf16: 'BF16' };

/** Minimax H3 Latent Upscaler (3D): the model, the target size, and the VRAM settings. */
export default function MinimaxH3LatentUpscaler3D(props: NodeEditorProps) {
  const { node, serverId, workflowId } = props;
  const changeMode = useDynamicComboChange(node, serverId, workflowId, 'mode', MODE_CHILDREN);

  const fields: SchemaFieldDef[] = [
    { inputKey: 'model_name', title: 'Upscale model', fallback: { kind: 'combo', options: [] } },
    {
      inputKey: 'mode',
      title: 'Size by',
      fallback: { kind: 'combo', options: Object.keys(MODE_CHILDREN) },
      labels: { 'scale by multiplier': 'Multiplier', 'target dimensions': 'Target size', megapixels: 'Megapixels' },
      onChange: changeMode,
    },
    { inputKey: 'mode.scale', title: 'Scale (×)', fallback: MODE_CHILDREN['scale by multiplier'].scale },
    {
      inputKey: 'mode.width',
      title: 'Width (px)',
      fallback: MODE_CHILDREN['target dimensions'].width,
      pairedWith: { inputKey: 'mode.height', title: 'Height (px)', rowTitle: 'Width × Height (px)', swappable: true },
    },
    { inputKey: 'mode.megapixels', title: 'Megapixels', fallback: MODE_CHILDREN.megapixels.megapixels },
    {
      inputKey: 'enable_temporal_chunking',
      title: 'Temporal chunking',
      fallback: { kind: 'boolean', default: true },
      hint: 'Saves VRAM on long videos and avoids end-frame flicker.',
    },
    {
      inputKey: 'align',
      title: 'Align to (px)',
      fallback: { kind: 'int', min: 1, max: 512, step: 1, default: 32 },
      hint: '32 is strongly recommended.',
      advanced: true,
    },
    {
      inputKey: 'force_unload',
      title: 'Unload after use',
      fallback: { kind: 'boolean', default: true },
      advanced: true,
    },
    {
      inputKey: 'device',
      title: 'Device',
      fallback: { kind: 'combo', options: ['cuda', 'rocm', 'cpu'] },
      labels: UPPER,
      advanced: true,
    },
    {
      inputKey: 'precision',
      title: 'Precision',
      fallback: { kind: 'combo', options: ['fp32', 'fp16', 'bf16'] },
      labels: UPPER,
      advanced: true,
    },
  ];
  return <SchemaNode {...props} fields={fields} />;
}
