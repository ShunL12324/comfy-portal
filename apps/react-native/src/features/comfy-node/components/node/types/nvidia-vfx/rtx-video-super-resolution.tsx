import { FieldSpec } from '@/features/comfy-node/utils/schema-inputs';
import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { useDynamicComboChange } from '../../common/use-dynamic-combo';

/** `resize_type` is a dynamic combo, its inputs stored as `resize_type.<input>`. */
const RESIZE_CHILDREN: Record<string, Record<string, FieldSpec>> = {
  'scale by multiplier': { scale: { kind: 'float', min: 1, max: 4, step: 0.01, default: 2 } },
  'target dimensions': {
    width: { kind: 'int', min: 64, max: 8192, step: 8, default: 1920 },
    height: { kind: 'int', min: 64, max: 8192, step: 8, default: 1080 },
  },
};

const QUALITIES = [
  'BICUBIC',
  ...['LOW', 'MEDIUM', 'HIGH', 'ULTRA'],
  ...['DENOISE', 'DEBLUR', 'HIGHBITRATE'].flatMap((mode) =>
    ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'].map((q) => `${mode}_${q}`),
  ),
  'STREAMING_MEDIUM',
  'STREAMING_ULTRA',
];

/** `DENOISE_HIGH` reads "Denoise high", `HIGHBITRATE_LOW` "High bitrate low". */
export function rtxQualityLabel(value: string): string {
  const text = value.toLowerCase().replace('highbitrate', 'high bitrate').replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const QUALITY_LABELS = Object.fromEntries(QUALITIES.map((value) => [value, rtxQualityLabel(value)]));

/** Denoise and deblur run at the input size, so the resize settings step aside. */
const keepsSize = (inputs: NodeEditorProps['node']['inputs']) =>
  typeof inputs.quality === 'string' && /^(DENOISE|DEBLUR)_/.test(inputs.quality);
const resizes = (inputs: NodeEditorProps['node']['inputs']) => !keepsSize(inputs);

/** NVIDIA VFX's RTX Video Super Resolution. */
export default function RTXVideoSuperResolution(props: NodeEditorProps) {
  const { node, serverId, workflowId } = props;
  const changeResize = useDynamicComboChange(node, serverId, workflowId, 'resize_type', RESIZE_CHILDREN);

  const fields: SchemaFieldDef[] = [
    {
      inputKey: 'quality',
      title: 'Quality',
      fallback: { kind: 'combo', options: QUALITIES, default: 'ULTRA' },
      labels: QUALITY_LABELS,
      hint: keepsSize(node.inputs) ? 'Denoise and deblur keep the input size.' : undefined,
    },
    {
      inputKey: 'resize_type',
      title: 'Resize by',
      fallback: { kind: 'combo', options: Object.keys(RESIZE_CHILDREN) },
      labels: { 'scale by multiplier': 'Multiplier', 'target dimensions': 'Target size' },
      onChange: changeResize,
      visible: resizes,
    },
    {
      inputKey: 'resize_type.scale',
      title: 'Scale (×)',
      fallback: RESIZE_CHILDREN['scale by multiplier'].scale,
      visible: (inputs) => resizes(inputs) && inputs.resize_type !== 'target dimensions',
    },
    {
      inputKey: 'resize_type.width',
      title: 'Width (px)',
      fallback: RESIZE_CHILDREN['target dimensions'].width,
      pairedWith: {
        inputKey: 'resize_type.height',
        title: 'Height (px)',
        rowTitle: 'Width × Height (px)',
        swappable: true,
      },
      visible: (inputs) => resizes(inputs) && inputs.resize_type !== 'scale by multiplier',
    },
    { inputKey: 'strength', title: 'Strength', fallback: { kind: 'float', min: 0, max: 1, step: 0.01, default: 1 } },
    {
      inputKey: 'image_encoding',
      title: 'Pixel encoding',
      fallback: { kind: 'combo', options: ['8-bit RGB', '10-bit RGB (RGB10A2)'] },
      advanced: true,
    },
  ];
  return <SchemaNode {...props} fields={fields} />;
}
