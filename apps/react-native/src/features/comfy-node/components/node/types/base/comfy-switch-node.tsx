import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** Core If/Else Switch (`ComfySwitchNode`): passes one of its two wired inputs on. */
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'switch',
    title: 'Switch',
    fallback: { kind: 'boolean', default: false },
    hint: 'On passes the true input on; off, the false input.',
  },
];

export default function ComfySwitchNode(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
