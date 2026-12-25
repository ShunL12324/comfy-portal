import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** The operands (`values.a`, `values.b`, ...) are always wired, so only the expression is editable. */
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'expression',
    title: 'Expression',
    placeholder: 'a + b',
    fallback: { kind: 'string', multiline: false },
    hint: 'Operands a, b, c… are the connected inputs, in order.',
  },
];

export default function ComfyMathExpression(props: NodeEditorProps) {
  const inputs = props.node.inputs;
  const count = Object.keys(inputs).filter((key) => Array.isArray(inputs[key])).length;
  const fields = count === 2 ? [{ ...FIELDS[0], hint: 'a and b are the connected inputs, in order.' }] : FIELDS;
  return <SchemaNode {...props} fields={fields} />;
}
