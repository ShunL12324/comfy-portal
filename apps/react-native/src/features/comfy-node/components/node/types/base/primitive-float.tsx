import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/**
 * Core Float (`PrimitiveFloat`) and KJNodes' Float Constant: one unbounded
 * number. Both declare ±2^63 or more, so the stepper stops at the safe-integer
 * bounds, and ± moves by 0.01 even where the node's step is 0.00001.
 */
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'value',
    title: 'Value',
    fallback: { kind: 'float', min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER, step: 0.01 },
  },
];

export default function PrimitiveFloat(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
