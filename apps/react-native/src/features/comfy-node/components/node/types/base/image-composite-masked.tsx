import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { POSITION_FIELD } from './image-position';

const FIELDS: SchemaFieldDef[] = [
  { ...POSITION_FIELD, hint: 'Where the source lands on the destination.' },
  { inputKey: 'resize_source', title: 'Resize source to destination', fallback: { kind: 'boolean', default: false } },
];

/** Core Image Composite Masked (`ImageCompositeMasked`). */
export default function ImageCompositeMasked(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
