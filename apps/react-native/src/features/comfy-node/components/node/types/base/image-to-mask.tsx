import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'channel',
    title: 'Channel',
    fallback: { kind: 'combo', options: ['red', 'green', 'blue', 'alpha'] },
    labels: { red: 'Red', green: 'Green', blue: 'Blue', alpha: 'Alpha' },
  },
];

/** Core Convert Image to Mask (`ImageToMask`). */
export default function ImageToMask(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
