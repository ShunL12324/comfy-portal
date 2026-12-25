import * as real from 'zlib';
import { constants, gunzipSync, gzipSync } from '@/shims/node-zlib';

const text = 'comfy portal '.repeat(500);
const bytes = new TextEncoder().encode(text);

test('gzip output is real gzip, and real gzip inflates back', () => {
  const ours = gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION });
  expect(ours[0]).toBe(0x1f);
  expect(ours[1]).toBe(0x8b);
  expect(real.gunzipSync(ours).toString()).toBe(text);
  expect(new TextDecoder().decode(gunzipSync(real.gzipSync(bytes)))).toBe(text);
});

test('levels match Node constants', () => {
  expect(constants.Z_BEST_SPEED).toBe(real.constants.Z_BEST_SPEED);
  expect(constants.Z_BEST_COMPRESSION).toBe(real.constants.Z_BEST_COMPRESSION);
  expect(constants.Z_DEFAULT_COMPRESSION).toBe(real.constants.Z_DEFAULT_COMPRESSION);
  expect(gzipSync(bytes, { level: 1 }).length).toBeGreaterThanOrEqual(gzipSync(bytes, { level: 9 }).length);
});

test('maxOutputLength stops a zip bomb like Node does', () => {
  const bomb = real.gzipSync(Buffer.alloc(8 * 1024 * 1024));
  expect(() => real.gunzipSync(bomb, { maxOutputLength: 1024 })).toThrow(/larger than 1024 bytes/);
  expect(() => gunzipSync(bomb, { maxOutputLength: 1024 })).toThrow(/larger than 1024 bytes/);
  expect(gunzipSync(bomb, { maxOutputLength: 8 * 1024 * 1024 }).length).toBe(8 * 1024 * 1024);
});

test('corrupt input is an error, not empty output', () => {
  expect(() => gunzipSync(new Uint8Array([1, 2, 3, 4]))).toThrow();
});
