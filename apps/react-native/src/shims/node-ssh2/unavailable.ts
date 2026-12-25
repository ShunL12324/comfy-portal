// fs, path, child_process, tls, http and https: only ssh2's agent, SFTP
// fastGet/fastPut and HTTP agents use them, and the sandbox uses none of those.
const unavailable = () => {
  throw new Error('not available in the sandbox');
};
module.exports = new Proxy(
  { resolve: (...parts: string[]) => parts.join('/') },
  { get: (target, key) => (key in target ? (target as Record<string | symbol, unknown>)[key] : unavailable) },
);
