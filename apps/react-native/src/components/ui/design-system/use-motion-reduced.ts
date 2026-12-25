import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

// Reanimated's synchronous value is a startup snapshot. Subscribe once for the entire
// mounted tree (including virtualised grids), and re-read after a gap with no subscribers.
const listeners = new Set<() => void>();
let current: boolean | undefined;
let disconnect: (() => void) | undefined;

function update(value: boolean) {
  if (value === current) return;
  current = value;
  listeners.forEach((notify) => notify());
}

function suspended(state: AppStateStatus) {
  return state === 'background' || state === 'inactive';
}

function connect() {
  let foreground = !suspended(AppState.currentState);
  let revision = 0;
  const read = async () => {
    const request = ++revision;
    let reduced = true;
    try {
      reduced = await AccessibilityInfo.isReduceMotionEnabled();
    } catch {
      // A failed read keeps the view still until a notification or the next foreground read.
    }
    if (request === revision) update(reduced);
  };
  const motion = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
    revision++;
    if (foreground) update(value);
  });
  const app = AppState.addEventListener('change', (state) => {
    const next = !suspended(state);
    if (foreground === next) return;
    foreground = next;
    // Stop immediately on blur. During resume, keep every consumer still until the
    // fresh preference arrives, even if no system event was delivered in the background.
    if (foreground) void read();
    else {
      revision++;
      update(true);
    }
  });
  if (foreground) void read();
  else update(true);
  return () => {
    revision++;
    app?.remove();
    motion?.remove();
  };
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  if (listeners.size === 1) disconnect = connect();
  return () => {
    listeners.delete(notify);
    if (!listeners.size) {
      disconnect?.();
      disconnect = undefined;
      // Reanimated's startup value can be stale when a new tree subscribes after a gap.
      current = true;
    }
  };
}

const serverSnapshot = () => true;

/** Stay still when requested by the system and while the foreground preference is unknown. */
export function useMotionReduced(): boolean {
  const startup = useReducedMotion();
  return useSyncExternalStore(
    subscribe,
    () => current ?? (startup || suspended(AppState.currentState)),
    serverSnapshot,
  );
}
