import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';

/**
 * The MiniMax H3 crop helpers. Boxes and images are wired; the sizes here are
 * in source-video pixels, which each node converts for its crop.
 */
const feather = (fallback: number, max?: number): SchemaFieldDef => ({
  inputKey: 'feather',
  title: 'Feather (source px)',
  fallback: { kind: 'int', min: 0, max, step: 1, default: fallback },
});

const margin = (fallback: number, max: number, title = 'Margin (source px)'): SchemaFieldDef => ({
  inputKey: 'margin',
  title,
  fallback: { kind: 'int', min: 0, max, step: 1, default: fallback },
});

const SCALE_BOXES: SchemaFieldDef[] = [{ ...feather(24), title: 'Paste-back feather (source px)' }];
const MARGIN_TO_SCALE: SchemaFieldDef[] = [margin(32, 4096, 'Margin per side (source px)')];
const PX_TO_CROP_PX: SchemaFieldDef[] = [margin(4, 1024), feather(4, 1024)];

/** Scale crop boxes to full resolution. */
export function MiniMaxScaleBoxes(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={SCALE_BOXES} />;
}

/** Crop margin (px) to crop scale. */
export function MiniMaxMarginPxToScale(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={MARGIN_TO_SCALE} />;
}

/** Source px to crop px. */
export function MiniMaxPxToCropPx(props: NodeEditorProps) {
  return <SchemaNode {...props} fields={PX_TO_CROP_PX} />;
}
