import { useState, useSyncExternalStore } from 'react';

/**
 * The open modal sheets, oldest first. The root dims the page once.
 * Only the top sheet takes input, and a pushed child moves the parent out of view. A sheet joins when
 * it starts to present and leaves as soon as it starts closing, revealing its parent.
 */
let stack: readonly string[] = [];
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((listener) => listener());
}

/** A sheet starts to present. Presenting again (a snap to another detent) keeps its place. */
export function enterSheetStack(id: string) {
  if (stack.includes(id)) return;
  stack = [...stack, id];
  emit();
}

/** A sheet starts to close, or has gone. */
export function leaveSheetStack(id: string) {
  if (!stack.includes(id)) return;
  stack = stack.filter((entry) => entry !== id);
  emit();
}

/** A keyboard measurement may finish after the sheet started closing or another sheet took over. */
export function isTopSheet(id: string) {
  return stack.at(-1) === id;
}

/** Whether a newer sheet lies over this one. */
export function isSheetCovered(id: string, entries: readonly string[] = stack) {
  const index = entries.indexOf(id);
  return index >= 0 && index < entries.length - 1;
}

/** How many modal sheets are open, e.g. to keep a toast clear of the top sheet. */
export function sheetStackDepth(entries: readonly string[] = stack) {
  return entries.length;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function snapshot() {
  return stack;
}

export function useSheetLayerState(id: string) {
  const entries = useSyncExternalStore(subscribe, snapshot, snapshot);
  // Closing leaves the logical stack before the native sheet reaches the bottom. Only
  // the last root keeps fading its scrim during that exit, never a still-closing child.
  const [wasRoot, setWasRoot] = useState(entries[0] === id);
  const root = entries.length ? entries[0] === id : wasRoot;
  if (root !== wasRoot) setWasRoot(root);
  return { covered: isSheetCovered(id, entries), root };
}

/** Test-only: forget every sheet. */
export function resetSheetStack() {
  stack = [];
  emit();
}
