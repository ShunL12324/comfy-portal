import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { POSITION_FIELD } from './image-position';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'operation',
    title: 'Operation',
    fallback: { kind: 'combo', options: ['multiply', 'add', 'subtract', 'and', 'or', 'xor'] },
    labels: { multiply: 'Multiply', add: 'Add', subtract: 'Subtract', and: 'AND', or: 'OR', xor: 'XOR' },
  },
  { ...POSITION_FIELD, hint: 'Where the source mask lands on the destination.' },
];

/** Core Combine Masks (`MaskComposite`). */
export default function MaskComposite(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
