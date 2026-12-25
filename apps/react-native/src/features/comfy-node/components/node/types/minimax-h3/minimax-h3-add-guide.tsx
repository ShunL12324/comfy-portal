import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** Core Add Guide for MiniMax H3: what to anchor is wired in; only the frame is set here. */
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'frame_idx',
    title: 'Frame index',
    fallback: { kind: 'int', min: -9999, max: 9999, step: 1, default: 0 },
    hint: 'Negative values count from the end of the video.',
  },
];

export default function MiniMaxH3AddGuide(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
