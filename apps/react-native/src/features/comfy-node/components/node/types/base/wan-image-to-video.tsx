import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import { CORE_NUMBER_SPECS } from './core-number-specs';

const SPECS = CORE_NUMBER_SPECS.WanImageToVideo;

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'width',
    title: 'Width',
    fallback: SPECS.width,
    pairedWith: { inputKey: 'height', title: 'Height', rowTitle: 'Canvas', swappable: true },
  },
  { inputKey: 'length', title: 'Length (frames)', fallback: SPECS.length },
  { inputKey: 'batch_size', title: 'Batch size', fallback: SPECS.batch_size },
];

export default function WanImageToVideo(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
