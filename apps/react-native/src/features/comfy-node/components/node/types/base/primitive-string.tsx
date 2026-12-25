import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** Core Text (`PrimitiveString`): a single line. The multiline variant has its own card. */
const FIELDS: SchemaFieldDef[] = [
  { inputKey: 'value', title: 'Value', placeholder: 'Text', fallback: { kind: 'string', multiline: false } },
];

export default function PrimitiveString(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
