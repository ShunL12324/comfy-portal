import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** SAM3's tracking settings, shared with MiniMax's SAM3 Optional Exclusion. */
export const SAM3_TRACKING_FIELDS: SchemaFieldDef[] = [
  { inputKey: 'stride', title: 'Frame stride', fallback: { kind: 'int', min: 1, max: 16, step: 1 } },
  {
    inputKey: 'detection_every_frames',
    title: 'Detect every N frames',
    fallback: { kind: 'int', min: 1, max: 120, step: 1 },
  },
  { inputKey: 'flow_width', title: 'Flow width (px)', fallback: { kind: 'int', min: 128, max: 1024, step: 32 } },
  { inputKey: 'motion_compensation', title: 'Motion compensation', fallback: { kind: 'boolean' } },
];

export default function SAM3TemporalMask(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={SAM3_TRACKING_FIELDS} />;
}
