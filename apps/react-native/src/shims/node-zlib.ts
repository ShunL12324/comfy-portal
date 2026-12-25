/**
 * `node:zlib` for just-bash on React Native and web (see metro.config.js).
 *
 * just-bash's browser build still imports `gzipSync`, `gunzipSync` and three
 * compression-level constants for gzip, gunzip, zcat and `rg -z`. This
 * implements exactly that surface with pako, including Node's
 * `maxOutputLength`: inflation stops at the limit instead of decompressing a
 * zip bomb into memory first.
 */
import { Deflate, Inflate } from 'pako';

export const constants = {
  Z_BEST_SPEED: 1,
  Z_BEST_COMPRESSION: 9,
  Z_DEFAULT_COMPRESSION: -1,
};

interface ZlibOptions {
  level?: number;
  maxOutputLength?: number;
}

type Engine = Deflate | Inflate;
type Level = -1 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

function tooLarge(limit: number) {
  const error = new RangeError(`Cannot create a Buffer larger than ${limit} bytes`) as RangeError & { code: string };
  error.code = 'ERR_BUFFER_TOO_LARGE';
  return error;
}

function toBytes(data: ArrayBuffer | ArrayBufferView | string): Uint8Array {
  if (typeof data === 'string') return new TextEncoder().encode(data);
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

function run(engine: Engine, data: ArrayBuffer | ArrayBufferView | string, limit?: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let total = 0;
  engine.onData = (chunk) => {
    const bytes = chunk as Uint8Array;
    total += bytes.length;
    if (limit !== undefined && total > limit) throw tooLarge(limit);
    chunks.push(bytes);
  };
  engine.push(toBytes(data), true);
  if (engine.err) {
    const error = new Error(engine.msg || 'zlib error') as Error & { code: string };
    error.code = 'Z_DATA_ERROR';
    throw error;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

export function gzipSync(data: ArrayBuffer | ArrayBufferView | string, options: ZlibOptions = {}): Uint8Array {
  const level = Math.max(-1, Math.min(9, Math.trunc(options.level ?? constants.Z_DEFAULT_COMPRESSION))) as Level;
  return run(new Deflate({ gzip: true, level }), data, options.maxOutputLength);
}

export function gunzipSync(data: ArrayBuffer | ArrayBufferView | string, options: ZlibOptions = {}): Uint8Array {
  // 16 + 15: gzip framing with the full 32 KB window, as Node's gunzip.
  return run(new Inflate({ windowBits: 16 + 15 }), data, options.maxOutputLength);
}

export default { constants, gzipSync, gunzipSync };
