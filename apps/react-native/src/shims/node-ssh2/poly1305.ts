// ssh2 awaits this WebAssembly Poly1305 before every connection. Hermes has no
// WebAssembly, so it resolves to a module whose function is never called: the
// sandbox does not offer chacha20-poly1305, only AES-GCM and AES-CTR.
module.exports = async () => ({
  HEAPU8: new Uint8Array(16),
  _malloc: () => 0,
  cwrap: () => () => {
    throw new Error('chacha20-poly1305 is not available in the sandbox');
  },
});
