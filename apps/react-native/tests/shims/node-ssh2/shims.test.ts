import { Buffer as NpmBuffer } from 'buffer';

jest.mock('react-native-quick-crypto', () => ({
  __esModule: true,
  default: {
    getCiphers: () => ['AES-128-GCM', 'AES-256-CTR', 'ChaCha20-Poly1305'],
    getHashes: () => ['SHA1', 'SHA2-256', 'SHA2-512', 'SHA2-512/256', 'RIPEMD-160', 'MD5'],
    getDiffieHellman: (name: string) => ({ group: name }),
  },
}));

test("crypto lists Node's cipher and hash names next to OpenSSL's", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const crypto = require('@/shims/node-ssh2/crypto');
  expect(crypto.getCiphers()).toEqual(
    expect.arrayContaining(['AES-128-GCM', 'aes-128-gcm', 'aes-256-ctr', 'chacha20-poly1305']),
  );
  expect(crypto.getHashes()).toEqual(
    expect.arrayContaining(['SHA2-256', 'sha1', 'sha256', 'sha512', 'sha512-256', 'ripemd160', 'md5']),
  );
  expect(crypto.createDiffieHellmanGroup('modp14')).toEqual({ group: 'modp14' });
});

test('zlib hands ssh2 an inflate handle class that only fails when a session is compressed', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const zlib = require('@/shims/node-ssh2/zlib');
  const ZlibHandle = zlib.createInflate()._handle.constructor;
  expect(typeof ZlibHandle).toBe('function');
  expect(() => new ZlibHandle(2)).toThrow('SSH compression is not available');
});

test('Buffer[Symbol.species] cuts a view over the same memory, as ssh2 expects of FastBuffer', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/features/agent/sandbox/ssh/buffer-internals');
  const FastBuffer = (
    NpmBuffer as unknown as Record<symbol, new (buffer: ArrayBuffer, offset: number, length: number) => Uint8Array>
  )[Symbol.species];
  const whole = NpmBuffer.from([1, 2, 3, 4]);
  const view = new FastBuffer(whole.buffer, whole.byteOffset + 1, 2);
  expect(Array.from(view)).toEqual([2, 3]);
  view[0] = 9;
  expect(whole[1]).toBe(9);
});
