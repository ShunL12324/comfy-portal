import SchemaNode, { type NodeEditorProps, type SchemaFieldDef } from '../../common/schema-node';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'clip_name1',
    title: 'First encoder',
    fallback: { kind: 'combo', options: [] },
    modelFolders: 'text_encoders',
  },
  {
    inputKey: 'clip_name2',
    title: 'Second encoder',
    fallback: { kind: 'combo', options: [] },
    modelFolders: 'text_encoders',
  },
  {
    inputKey: 'type',
    title: 'Type',
    fallback: { kind: 'combo', options: ['sdxl', 'sd3', 'flux', 'hunyuan_video', 'hidream', 'hunyuan_image'] },
  },
  { inputKey: 'device', title: 'Device', fallback: { kind: 'combo', options: ['default', 'cpu'] }, advanced: true },
];
export default function DualCLIPLoader(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
