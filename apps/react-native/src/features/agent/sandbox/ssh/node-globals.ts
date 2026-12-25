/**
 * The two Node globals ssh2 and readable-stream touch that Hermes lacks:
 * `__dirname` (ssh2's Pageant agent builds a path to pagent.exe when its
 * module loads) and `process.nextTick` (stream and channel callbacks).
 * Filled only when missing.
 */
const g = globalThis as unknown as { __dirname?: string; __filename?: string; process?: Record<string, unknown> };

g.__dirname ??= '/';
g.__filename ??= '/index.js';
g.process ??= {};
if (typeof g.process.nextTick !== 'function')
  g.process.nextTick = (callback: (...args: unknown[]) => void, ...args: unknown[]) =>
    queueMicrotask(() => callback(...args));
