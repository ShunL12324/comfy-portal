import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { SAM3_TRACKING_FIELDS } from '../base/sam3-temporal-mask';

/** SAM3 Temporal Mask's tracking settings, for the subjects the text names. */
const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'text',
    title: 'Exclude',
    placeholder: 'What to leave out, e.g. hands',
    fallback: { kind: 'string', multiline: true, default: '' },
  },
  ...SAM3_TRACKING_FIELDS,
];

/** MiniMax swap tools' SAM3 Optional Exclusion. */
export default function SAM3OptionalExclusion(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
