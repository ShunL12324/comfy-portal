export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** How far `t` has come from `a` to `b`, 0…1. */
export const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const smoother = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
export const fast = (t: number, power = 3) => 1 - (1 - t) ** power;
export const slow = (t: number, power = 3) => t ** power;

/** 0 → 1 with a small swing past the end; `t` 0…1 covers the whole swing. */
export function spring(t: number, damping = 0.62, turns = 1.35) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const w = turns * Math.PI * 2;
  const d = (damping / Math.sqrt(1 - damping * damping)) * w;
  const rest = Math.exp(-d * t) * (Math.cos(w * t) + (d / w) * Math.sin(w * t));
  return 1 - rest * (1 - smooth(seg(t, 0.8, 1)));
}

/** A smooth line through the points that never swings past them (monotone cubic). */
export function track(points: [number, number][]) {
  const n = points.length;
  const x = points.map((p) => p[0]);
  const y = points.map((p) => p[1]);
  const slope = x.slice(1).map((v, i) => (y[i + 1] - y[i]) / (v - x[i]));
  const m = y.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const a = slope[i - 1];
    const b = slope[i];
    if (a * b <= 0) return 0;
    const h0 = x[i] - x[i - 1];
    const h1 = x[i + 1] - x[i];
    return (3 * (h0 + h1)) / ((2 * h1 + h0) / a + (h1 + 2 * h0) / b);
  });
  return (t: number) => {
    if (t <= x[0]) return y[0];
    if (t >= x[n - 1]) return y[n - 1];
    let i = 0;
    while (t > x[i + 1]) i++;
    const h = x[i + 1] - x[i];
    const s = (t - x[i]) / h;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * h * m[i] + (-2 * s3 + 3 * s2) * y[i + 1] + (s3 - s2) * h * m[i + 1];
  };
}

/** A number that is always the same for the same place in a list. */
export function chance(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
