import SchemaNode, { type SchemaFieldDef, type NodeEditorProps } from '../../common/schema-node';
const fields: SchemaFieldDef[] = [
  {
    inputKey: 'upscale_method',
    title: 'Method',
    fallback: { kind: 'combo', options: ['nearest-exact', 'bilinear', 'area', 'bicubic', 'lanczos'] },
  },
  {
    inputKey: 'width',
    title: 'Width',
    fallback: { kind: 'int', min: 0, max: 10000, step: 1 },
    pairedWith: { inputKey: 'height', title: 'Height', rowTitle: 'Canvas', swappable: true },
  },
  { inputKey: 'crop', title: 'Crop', fallback: { kind: 'combo', options: ['disabled', 'center'] } },
];
export default function ImageScale(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={fields} />;
}
