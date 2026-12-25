import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

/**
 * The system's Reduce Transparency setting: iOS's accessibility switch, the browser's
 * `prefers-reduced-transparency` on web. Android has none, so it stays false there.
 * One subscription serves every surface that asks.
 */
let enabled = false;
const listeners = new Set<() => void>();
let started = false;

function set(next: boolean) {
  if (next === enabled) return;
  enabled = next;
  listeners.forEach((listener) => listener());
}

function start() {
  if (started) return;
  started = true;
  if (Platform.OS === 'ios') {
    void AccessibilityInfo.isReduceTransparencyEnabled().then(set);
    AccessibilityInfo.addEventListener('reduceTransparencyChanged', set);
  } else if (Platform.OS === 'web' && typeof window !== 'undefined' && window.matchMedia) {
    const query = window.matchMedia('(prefers-reduced-transparency: reduce)');
    set(query.matches);
    query.addEventListener?.('change', (event) => set(event.matches));
  }
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => enabled;

export function useReduceTransparency() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
