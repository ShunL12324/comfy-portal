// Node's crypto for ssh2, from react-native-quick-crypto (native OpenSSL).
import QuickCrypto from 'react-native-quick-crypto';

const crypto = QuickCrypto as unknown as Record<string, any>;

// quick-crypto lists OpenSSL 3 names (AES-128-GCM, SHA2-256); ssh2 looks its
// ciphers and MACs up by Node's (aes-128-gcm, sha256). Both kinds are accepted
// by createCipheriv and createHmac, so the lists carry both.
const withNodeNames = (names: string[], rename: (name: string) => string) => [
  ...new Set([...names, ...names.map((name) => rename(name.toLowerCase()))]),
];
const nodeHashName = (name: string) =>
  name
    .replace(/^sha2-(\d+)\/(\d+)$/, 'sha$1-$2')
    .replace(/^sha2-/, 'sha')
    .replace(/^ripemd-160$/, 'ripemd160');

module.exports = {
  ...crypto,
  getCiphers: () => withNodeNames(crypto.getCiphers(), (name) => name),
  getHashes: () => withNodeNames(crypto.getHashes(), nodeHashName),
  // ssh2's diffie-hellman-group14/16 key exchange asks for a named group by this older name.
  createDiffieHellmanGroup: (name: string) => crypto.getDiffieHellman(name),
};
