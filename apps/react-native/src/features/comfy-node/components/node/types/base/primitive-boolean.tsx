import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [{ inputKey: 'value', title: 'Value', fallback: { kind: 'boolean' } }];

/** Core Boolean (`PrimitiveBoolean`): one switch. */
export default function PrimitiveBoolean(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
