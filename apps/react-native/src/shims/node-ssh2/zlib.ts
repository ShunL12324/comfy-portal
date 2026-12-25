// ssh2 loads zlib for the "zlib@openssh.com" compression it can negotiate.
// The sandbox offers only "none". At load ssh2 takes the class of an inflate
// stream's native handle, which it constructs only for a compressed session.
class ZlibHandle {
  constructor() {
    throw new Error('SSH compression is not available in the sandbox');
  }
}
const unavailable = () => {
  throw new Error('SSH compression is not available in the sandbox');
};
module.exports = {
  createInflate: () => ({ _handle: Object.create(ZlibHandle.prototype) }),
  createDeflate: unavailable,
  constants: {
    DEFLATE: 1,
    INFLATE: 2,
    Z_DEFAULT_CHUNK: 16384,
    Z_DEFAULT_COMPRESSION: -1,
    Z_DEFAULT_MEMLEVEL: 8,
    Z_DEFAULT_STRATEGY: 0,
    Z_DEFAULT_WINDOWBITS: 15,
    Z_PARTIAL_FLUSH: 1,
  },
};
