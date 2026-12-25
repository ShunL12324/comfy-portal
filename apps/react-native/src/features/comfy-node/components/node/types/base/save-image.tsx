import SchemaNode, { type NodeEditorProps, type SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [
  { inputKey: 'filename_prefix', title: 'Filename prefix', fallback: { kind: 'string', multiline: false } },
];

export default function SaveImage(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
