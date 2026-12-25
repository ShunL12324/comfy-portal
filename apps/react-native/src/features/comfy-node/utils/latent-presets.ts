import type { NumberSpec } from './schema-inputs';

export interface LatentPreset {
  label: string;
  width: number;
  height: number;
}

export interface LatentSize {
  width: number;
  height: number;
}

/** Editable dimensions stay visible below the four quick ratios. */
const LATENT_PRESETS: readonly LatentPreset[] = [
  { label: '4:5', width: 1024, height: 1280 },
  { label: '1:1', width: 1024, height: 1024 },
  { label: '5:4', width: 1280, height: 1024 },
  { label: '4:7', width: 768, height: 1344 },
];
/** Whether `spec` accepts `value`: within its bounds and on its step's grid (relative to the server minimum). */
export function acceptsValue(spec: NumberSpec, value: number): boolean {
  if (!Number.isSafeInteger(value) || value < Math.max(1, spec.min ?? 1)) return false;
  if (spec.max !== undefined && value > spec.max) return false;
  const step = spec.step ?? (spec.kind === 'int' ? 1 : 0);
  if (step <= 0) return true;
  const steps = (value - (spec.min ?? 0)) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-9;
}

/** The presets both sides' specs accept, so picking one never writes a size the server would refuse. */
export function latentPresets(width: NumberSpec, height: NumberSpec, limit?: number): LatentPreset[] {
  return LATENT_PRESETS.filter(
    (preset) =>
      acceptsValue(width, preset.width) &&
      acceptsValue(height, preset.height) &&
      (limit === undefined || preset.width * preset.height < limit),
  );
}

export function sizeError(
  raw: { width: string; height: string },
  width: NumberSpec,
  height: NumberSpec,
  limit?: number,
) {
  for (const key of ['width', 'height'] as const) {
    const spec = key === 'width' ? width : height;
    if (!/^\d+$/.test(raw[key].trim()) || !acceptsValue(spec, Number(raw[key]))) {
      const bounds = spec.max != null ? `between ${spec.min ?? 1} and ${spec.max}` : `at least ${spec.min ?? 1}`;
      const step = (spec.step ?? 1) > 1 ? `, in steps of ${spec.step}` : '';
      return `${key === 'width' ? 'Width' : 'Height'} must be ${bounds}${step}.`;
    }
  }
  if (limit !== undefined && Number(raw.width) * Number(raw.height) >= limit) return 'Choose a smaller canvas.';
}
