import SchemaNode, { type SchemaFieldDef, type NodeEditorProps } from '../../common/schema-node';
const fields: SchemaFieldDef[] = [
  {
    inputKey: 'width',
    title: 'Width',
    fallback: { kind: 'int', min: 0, max: 10000, step: 1 },
    pairedWith: { inputKey: 'height', title: 'Height', rowTitle: 'Canvas', swappable: true },
  },
  { inputKey: 'crop_w', title: 'Horizontal crop', fallback: { kind: 'int', min: 0, max: 10000, step: 1 } },
  { inputKey: 'crop_h', title: 'Vertical crop', fallback: { kind: 'int', min: 0, max: 10000, step: 1 } },
  { inputKey: 'target_width', title: 'Target width', fallback: { kind: 'int', min: 0, max: 10000, step: 1 } },
  { inputKey: 'target_height', title: 'Target height', fallback: { kind: 'int', min: 0, max: 10000, step: 1 } },
  { inputKey: 'text_g', title: 'Global prompt', fallback: { kind: 'string', multiline: true } },
  { inputKey: 'text_l', title: 'Local prompt', fallback: { kind: 'string', multiline: true } },
];
export default function CLIPTextEncodeSDXL(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={fields} />;
}
