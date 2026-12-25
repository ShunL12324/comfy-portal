/**
 * Web APIs just-bash expects that Hermes doesn't ship.
 *
 * Imported for its side effects by the sandbox before just-bash loads. Each
 * patch only fills a gap, so a runtime that already has the API (web, or a
 * later React Native) keeps its own. ReadableStream/TransformStream come from
 * `@/shims/ai-sdk-streams`, which app/_layout.tsx loads first.
 *
 * - `crypto.getRandomValues` (mktemp, $RANDOM) and `crypto.subtle.digest`
 *   (sha1sum, sha256sum, sha512sum) go through expo-crypto.
 * - `AbortSignal.any` / `.timeout` and `signal.throwIfAborted()` back curl's
 *   timeouts and cancellation.
 * - `DOMException` names timeout and abort errors.
 * - `DecompressionStream` / `CompressionStream` are pako transforms.
 * - `Buffer` (the `buffer` package) for gzip and base64.
 */
import { Buffer } from 'buffer';
import * as ExpoCrypto from 'expo-crypto';
import { Deflate, Inflate } from 'pako';

type Global = Record<string, any>;
const g = globalThis as unknown as Global;

// gzip, base64 and a few other just-bash commands reach for Node's Buffer when it exists.
if (typeof g.Buffer === 'undefined') g.Buffer = Buffer;

if (typeof g.DOMException !== 'function') {
  g.DOMException = class DOMException extends Error {
    constructor(message = '', name = 'Error') {
      super(message);
      this.name = name;
    }
  };
}

g.crypto ??= {};
if (typeof g.crypto.getRandomValues !== 'function') {
  g.crypto.getRandomValues = <T extends ArrayBufferView>(array: T) =>
    ExpoCrypto.getRandomValues(array as unknown as Uint8Array) as unknown as T;
}
if (typeof g.crypto.subtle?.digest !== 'function') {
  const algorithms: Record<string, ExpoCrypto.CryptoDigestAlgorithm> = {
    'SHA-1': ExpoCrypto.CryptoDigestAlgorithm.SHA1,
    'SHA-256': ExpoCrypto.CryptoDigestAlgorithm.SHA256,
    'SHA-384': ExpoCrypto.CryptoDigestAlgorithm.SHA384,
    'SHA-512': ExpoCrypto.CryptoDigestAlgorithm.SHA512,
  };
  g.crypto.subtle = {
    ...g.crypto.subtle,
    digest: async (algorithm: string | { name: string }, data: BufferSource) => {
      const name = (typeof algorithm === 'string' ? algorithm : algorithm.name).toUpperCase();
      const native = algorithms[name];
      if (!native) throw new g.DOMException(`Unrecognized algorithm ${name}`, 'NotSupportedError');
      // The native module takes a typed array; WebCrypto callers often pass the ArrayBuffer.
      const bytes = ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : new Uint8Array(data);
      return ExpoCrypto.digest(native, bytes);
    },
  };
}

if (typeof AbortSignal !== 'undefined') {
  const signal = AbortSignal as unknown as Global;
  if (typeof signal.any !== 'function') {
    signal.any = (signals: AbortSignal[]) => {
      const controller = new AbortController();
      for (const source of signals) {
        if (source.aborted) {
          controller.abort(source.reason);
          break;
        }
        source.addEventListener('abort', () => controller.abort(source.reason), { once: true });
      }
      return controller.signal;
    };
  }
  if (typeof signal.timeout !== 'function') {
    signal.timeout = (ms: number) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new g.DOMException('The operation timed out.', 'TimeoutError')), ms);
      return controller.signal;
    };
  }
  const prototype = AbortSignal.prototype as unknown as Global;
  if (typeof prototype.throwIfAborted !== 'function') {
    prototype.throwIfAborted = function throwIfAborted(this: AbortSignal) {
      if (this.aborted) throw this.reason ?? new g.DOMException('This operation was aborted', 'AbortError');
    };
  }
}

type Format = 'gzip' | 'deflate' | 'deflate-raw';

function pakoStream(engine: Deflate | Inflate) {
  return new TransformStream<Uint8Array, Uint8Array>({
    start(controller) {
      engine.onData = (chunk) => controller.enqueue(chunk as Uint8Array);
    },
    transform(chunk) {
      engine.push(chunk, false);
      if (engine.err) throw new TypeError(engine.msg);
    },
    flush() {
      engine.push(new Uint8Array(0), true);
      if (engine.err) throw new TypeError(engine.msg);
    },
  });
}

if (typeof g.DecompressionStream !== 'function' && typeof g.TransformStream === 'function') {
  g.DecompressionStream = class DecompressionStream {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable: WritableStream<Uint8Array>;
    constructor(format: Format) {
      const options = format === 'gzip' ? { windowBits: 16 + 15 } : format === 'deflate-raw' ? { raw: true } : {};
      ({ readable: this.readable, writable: this.writable } = pakoStream(new Inflate(options)));
    }
  };
}
if (typeof g.CompressionStream !== 'function' && typeof g.TransformStream === 'function') {
  g.CompressionStream = class CompressionStream {
    readonly readable: ReadableStream<Uint8Array>;
    readonly writable: WritableStream<Uint8Array>;
    constructor(format: Format) {
      const options = format === 'gzip' ? { gzip: true } : format === 'deflate-raw' ? { raw: true } : {};
      ({ readable: this.readable, writable: this.writable } = pakoStream(new Deflate(options)));
    }
  };
}
