import { Buffer as NpmBuffer } from 'buffer';

/**
 * ssh2 calls Node's internal Buffer fast paths (`utf8Write`, `utf8Slice`,
 * `latin1Slice`, …) more than a hundred times. The `buffer` package and
 * react-native-quick-crypto's Buffer don't have them; these are the public
 * equivalents, added only where missing (Node's own Buffer keeps its own).
 *
 * It also cuts packet views with `new Buffer[Symbol.species](arrayBuffer,
 * offset, length)`, Node's internal FastBuffer. Hermes typed arrays have no
 * species, and a Buffer called that way returns the same view.
 */
type Patchable = { prototype: Record<string, unknown> };

const encodings = [
  ['utf8', 'utf8'],
  ['latin1', 'latin1'],
  ['hex', 'hex'],
  ['base64', 'base64'],
  ['ascii', 'ascii'],
  ['ucs2', 'ucs2'],
] as const;

function patch(BufferClass: Patchable | undefined) {
  const prototype = BufferClass?.prototype as
    | (Record<string, unknown> & {
        write: (value: string, offset: number, length: number, encoding: string) => number;
        toString: (encoding: string, start: number, end: number) => string;
        length: number;
      })
    | undefined;
  if (!prototype) return;
  if (!(BufferClass as unknown as Record<symbol, unknown>)[Symbol.species])
    Object.defineProperty(BufferClass, Symbol.species, { configurable: true, get: () => BufferClass });
  for (const [name, encoding] of encodings) {
    if (typeof prototype[`${name}Write`] !== 'function')
      prototype[`${name}Write`] = function (this: typeof prototype, value: string, offset = 0, length?: number) {
        return this.write(value, offset, length ?? this.length - offset, encoding);
      };
    if (typeof prototype[`${name}Slice`] !== 'function')
      prototype[`${name}Slice`] = function (this: typeof prototype, start = 0, end = this.length) {
        return this.toString(encoding, start, end);
      };
  }
}

patch(NpmBuffer as unknown as Patchable);
patch((globalThis as { Buffer?: Patchable }).Buffer);
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  patch(require('@craftzdog/react-native-buffer').Buffer);
} catch {
  // Not installed: nothing hands ssh2 its buffers.
}
