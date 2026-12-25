import SchemaNode, { type SchemaFieldDef, type NodeEditorProps } from '../../common/schema-node';
const fields: SchemaFieldDef[] = [
  { inputKey: 'left', title: 'Left', fallback: { kind: 'int', min: 0, max: 16384, step: 1 } },
  { inputKey: 'top', title: 'Top', fallback: { kind: 'int', min: 0, max: 16384, step: 1 } },
  { inputKey: 'right', title: 'Right', fallback: { kind: 'int', min: 0, max: 16384, step: 1 } },
  { inputKey: 'bottom', title: 'Bottom', fallback: { kind: 'int', min: 0, max: 16384, step: 1 } },
  { inputKey: 'feathering', title: 'Feathering', fallback: { kind: 'int', min: 0, max: 16384, step: 1 } },
];
export default function ImagePadForOutpaint(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={fields} />;
}
