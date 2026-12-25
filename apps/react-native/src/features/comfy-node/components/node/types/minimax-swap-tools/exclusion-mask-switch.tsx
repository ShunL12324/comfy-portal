import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** MiniMax swap tools' Exclusion Mask Switch: both masks are wired; the prompt decides. */
const FIELDS: SchemaFieldDef[] = [
  { inputKey: 'prompt', title: 'Exclusion prompt', fallback: { kind: 'string', multiline: true } },
];

export default function ExclusionMaskSwitch(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
