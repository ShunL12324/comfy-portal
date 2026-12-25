import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'batch_index',
    title: 'Batch index (0 = first)',
    fallback: { kind: 'int', min: 0, max: 4095, step: 1, default: 0 },
  },
  { inputKey: 'length', title: 'Length (images)', fallback: { kind: 'int', min: 1, max: 4096, step: 1, default: 1 } },
];

/** Core Get Image from Batch (`ImageFromBatch`). */
export default function ImageFromBatch(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
