import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { RESIZE_METHODS } from './mvex-subject-crop-parallel';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'offset_x',
    title: 'X (px)',
    fallback: { kind: 'int', min: -8192, max: 8192, step: 1 },
    pairedWith: { inputKey: 'offset_y', title: 'Y (px)', rowTitle: 'Position', swappable: true },
  },
  {
    inputKey: 'feather',
    title: 'Feather (px)',
    fallback: { kind: 'int', min: 0, step: 1 },
  },
  { inputKey: 'resize_method', title: 'Resize method', fallback: { kind: 'combo', options: RESIZE_METHODS } },
];

export default function MVExSubjectUncrop(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
