import { useEffect } from 'react';

type PerfHooks = Record<string, Record<string, () => void>>;

/**
 * Hands `scripts/perf` the acts it can't reach from outside: a production bundle has no React DevTools hook to
 * press a button through. Inert unless the benchmark set `globalThis.__perfHooks` before the screen mounted.
 * `acts` must keep its identity across renders.
 */
export function usePerfHook(name: string, acts: Record<string, () => void>) {
  useEffect(() => {
    const hooks = (globalThis as { __perfHooks?: PerfHooks }).__perfHooks;
    if (!hooks) return;
    hooks[name] = acts;
    return () => {
      if (hooks[name] === acts) delete hooks[name];
    };
  }, [name, acts]);
}
