import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [
  { inputKey: 'strength', title: 'Strength', fallback: { kind: 'float', min: 0, max: 1, step: 0.05, default: 0.85 } },
];

/** MiniMax swap tools' Exclusion Mask Strength. */
export default function ExclusionMaskStrength(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
