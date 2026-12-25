Node core modules for `ssh2` (and its dependencies asn1, bcrypt-pbkdf and
tweetnacl) under React Native. `metro.config.js` points these packages'
`require('crypto')`, `require('net')` and so on here; nothing else in the app
sees them. The agent's `ssh` command (`src/features/agent/sandbox/ssh/`)
passes ssh2 an already-connected socket, so `net` and `dns` only have to load.

Jest runs ssh2 on Node's real modules, so these gaps show only on a device:

- `crypto.ts`: quick-crypto lists OpenSSL 3 names (`AES-128-GCM`, `SHA2-256`);
  ssh2 picks its ciphers and MACs by Node's names, and finds none without both.
- `zlib.ts`: ssh2 reads the class of an inflate handle when it loads.
- Hermes typed arrays have no `Symbol.species`, which ssh2 uses as Node's
  FastBuffer; `ssh/buffer-internals.ts` adds it, and `ssh/node-globals.ts`
  `__dirname` and `process.nextTick`.

To check on a phone, run the Agent tab's shell against a test server, e.g.
`ssh -v -p 2222 user@<mac-lan-ip> whoami`.
