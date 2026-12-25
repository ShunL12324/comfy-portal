import { SchemaFieldDef } from '../../common/schema-node';

/** ComfyUI's `MAX_RESOLUTION` (nodes.py). */
const MAX_RESOLUTION = 16384;

/** The paste offset of core Combine Masks and Image Composite Masked, as one X, Y row. */
export const POSITION_FIELD: SchemaFieldDef = {
  inputKey: 'x',
  title: 'X (px)',
  fallback: { kind: 'int', min: 0, max: MAX_RESOLUTION, step: 1, default: 0 },
  pairedWith: { inputKey: 'y', title: 'Y (px)', rowTitle: 'X, Y offset (px)' },
};
