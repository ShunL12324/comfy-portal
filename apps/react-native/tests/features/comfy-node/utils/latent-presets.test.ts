import { acceptsValue, latentPresets, sizeError } from '@/features/comfy-node/utils/latent-presets';
const side = (max: number, step: number) => ({ kind: 'int' as const, min: 16, max, step });
test('a value is in range and lies on the declared grid, including a nonzero origin', () => {
  expect(acceptsValue(side(16384, 8), 1024)).toBe(true);
  expect(acceptsValue(side(16384, 8), 1020)).toBe(false);
  expect(acceptsValue(side(768, 8), 1024)).toBe(false);
  expect(acceptsValue(side(4096, 32), 48)).toBe(true);
  expect(acceptsValue(side(4096, 32), 64)).toBe(false);
  for (const v of [0, 1.5, NaN, Infinity]) expect(acceptsValue({ kind: 'int' }, v)).toBe(false);
});
test('only sizes allowed by both server inputs and the limit are offered', () => {
  const wide = side(16384, 8);
  expect(latentPresets(wide, wide).map((p) => p.label)).toEqual(['4:5', '1:1', '5:4', '4:7']);
  expect(latentPresets(side(800, 8), wide).map((p) => p.label)).toEqual(['4:7']);
  expect(latentPresets(wide, side(768, 8))).toEqual([]);
  expect(latentPresets(wide, wide, 1024 * 1024).map((p) => p.label)).toEqual(['4:7']);
  expect(latentPresets(wide, wide, 768 * 1344)).toEqual([]);
});
test('custom dimensions never silently clamp or round on Set size', () => {
  const width = side(16384, 8),
    height = side(2048, 16);
  expect(sizeError({ width: '832', height: '1216' }, width, height)).toBeUndefined();
  for (const input of ['', '-8', '0', '0xff', '4e3', '832.5', '830', '40000']) {
    expect(sizeError({ width: input, height: '1216' }, width, height)).toMatch(/^Width/);
  }
  expect(sizeError({ width: '832', height: '1000' }, width, height)).toMatch(/^Height/);
  expect(sizeError({ width: '1024', height: '1024' }, width, height, 1024 * 1024)).toMatch(/smaller/);
});
