/**
 * ComfyUI's colour widget (`display: "color"`, core Empty Image) stores the
 * colour as one INT, 0xRRGGBB. On a card it reads as `#RRGGBB`.
 */
export const MAX_COLOR = 0xffffff;

/** `#RRGGBB` for a stored colour; out-of-range or fractional values are clamped and rounded first. */
export function colorIntToHex(value: unknown): string {
  const number = typeof value === 'number' ? value : Number(value);
  const clamped = Number.isFinite(number) ? Math.min(MAX_COLOR, Math.max(0, Math.round(number))) : 0;
  return `#${clamped.toString(16).padStart(6, '0').toUpperCase()}`;
}

/** The INT for typed hex (`#ff8800`, `ff8800`, `#f80`), or `null` when it isn't a colour. */
export function parseHexColor(text: string): number | null {
  const hex = text.trim().replace(/^#/, '');
  if (/^[0-9a-f]{3}$/i.test(hex)) return parseInt([...hex].map((digit) => digit + digit).join(''), 16);
  if (/^[0-9a-f]{6}$/i.test(hex)) return parseInt(hex, 16);
  return null;
}
