import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'blend_mode',
    title: 'Blend mode',
    fallback: { kind: 'combo', options: ['normal', 'multiply', 'screen', 'overlay', 'soft_light', 'difference'] },
    labels: {
      normal: 'Normal',
      multiply: 'Multiply',
      screen: 'Screen',
      overlay: 'Overlay',
      soft_light: 'Soft light',
      difference: 'Difference',
    },
  },
  {
    inputKey: 'blend_factor',
    title: 'Blend factor',
    fallback: { kind: 'float', min: 0, max: 1, step: 0.01, default: 0.5 },
    hint: '0 keeps image 1; 1 is the full blend with image 2.',
  },
];

/** Core Blend Images (`ImageBlend`). */
export default function ImageBlend(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
