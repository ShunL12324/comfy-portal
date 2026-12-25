/**
 * Out and back once a loop, eased in and out (quadratic): 0 at either end, 1 halfway. The live dot's
 * breath, used as a native timing's easing, which the native driver samples into frames.
 */
export function breath(phase: number) {
  const p = phase < 0.5 ? phase * 2 : 2 - phase * 2;
  return p < 0.5 ? 2 * p * p : 1 - 2 * (1 - p) * (1 - p);
}
