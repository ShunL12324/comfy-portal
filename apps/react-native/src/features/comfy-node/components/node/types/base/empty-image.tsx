import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/** ComfyUI's `MAX_RESOLUTION` (nodes.py). */
const MAX_RESOLUTION = 16384;

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'width',
    title: 'Width (px)',
    fallback: { kind: 'int', min: 1, max: MAX_RESOLUTION, step: 1, default: 512 },
    pairedWith: { inputKey: 'height', title: 'Height (px)', rowTitle: 'Width × Height (px)', swappable: true },
  },

  // One INT, 0xRRGGBB; its `display: "color"` draws it as a swatch and hex code.
  {
    inputKey: 'color',
    title: 'Color',
    fallback: { kind: 'int', min: 0, max: 0xffffff, step: 1, default: 0, display: 'color' },
  },
  { inputKey: 'batch_size', title: 'Images', fallback: { kind: 'int', min: 1, max: 4096, step: 1, default: 1 } },
];

/** Core Empty Image (`EmptyImage`): a solid-colour image batch. */
export default function EmptyImage(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={FIELDS} />;
}
