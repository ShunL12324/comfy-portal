import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ViewabilityConfig, ViewToken } from 'react-native';
import { nativeMenusAvailable } from './native-menu';

export interface MenuWindowOptions {
  /** Rows past each edge of the screen that get their menu too, after the ones on screen. */
  ahead: number;
  /** Rows past each edge of the screen that keep a menu they have; beyond them it goes. */
  keep: number;
  /** Menus created per idle slot. */
  batch: number;
  /** The wait after the list first shows its rows, so the screen's own animation goes first. */
  delay: number;
}

/** The pause between two batches, so each lands in its own frame. */
const BATCH_GAP_MS = 32;
/** An idle slot is waited for at most this long. */
const IDLE_TIMEOUT_MS = 500;

/** Runs `run` after `after` ms, once the JS thread is next idle. Returns a cancel. */
function whenIdle(run: () => void, after: number): () => void {
  let idle: number | undefined;
  const timer = setTimeout(() => {
    if (typeof requestIdleCallback === 'function') idle = requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    else run();
  }, after);
  return () => {
    clearTimeout(timer);
    if (idle !== undefined) cancelIdleCallback(idle);
  };
}

/**
 * Which rows of a list carry their system menu (`NativeMenu`). A SwiftUI menu host costs more to create than the
 * rest of a row, and a screen of them created with the rows froze the screen as it opened. So a list creates them
 * after its rows: once it first shows them and `delay` has passed, then while the JS thread is idle, `batch` at a
 * time, the rows on screen first, then `ahead` rows past each edge. A row that scrolls more than `keep` rows away
 * loses its menu. A row pressed before its menu exists gets it at once (`promote`).
 */
export class MenuWindow {
  private mounted = new Set<string>();
  private listeners = new Set<() => void>();
  private keys: readonly string[] = [];
  private first = -1;
  private last = -1;
  private started = false;
  private cancel: (() => void) | null = null;

  constructor(private readonly options: MenuWindowOptions) {}

  has = (key: string) => this.mounted.has(key);

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** The list's keys, in order. */
  setKeys(keys: readonly string[]) {
    this.keys = keys;
  }

  /** The rows on screen, by index. */
  setVisible(indices: number[]) {
    this.first = indices.length ? Math.min(...indices) : -1;
    this.last = indices.length ? Math.max(...indices) : -1;
    this.schedule();
  }

  /** Creates this row's menu now, in the next task rather than the press's own. */
  promote(key: string) {
    if (this.mounted.has(key)) return;
    setTimeout(() => {
      if (this.mounted.has(key)) return;
      this.mounted.add(key);
      this.emit();
    }, 0);
  }

  dispose() {
    this.cancel?.();
    this.cancel = null;
    this.listeners.clear();
  }

  /** Rows that want a menu, in the order they get one: on screen, then nearest first. */
  wanted(): string[] {
    if (this.first < 0) return [];
    const out = this.keys.slice(this.first, this.last + 1);
    for (let d = 1; d <= this.options.ahead; d++) {
      const below = this.keys[this.last + d];
      const above = this.first - d >= 0 ? this.keys[this.first - d] : undefined;
      if (below !== undefined) out.push(below);
      if (above !== undefined) out.push(above);
    }
    return out;
  }

  private schedule() {
    if (this.cancel) return;
    const after = this.started ? BATCH_GAP_MS : this.options.delay;
    this.started = true;
    this.cancel = whenIdle(this.step, after);
  }

  private step = () => {
    this.cancel = null;
    const { keep, batch } = this.options;
    const kept = new Set(this.first < 0 ? [] : this.keys.slice(Math.max(0, this.first - keep), this.last + keep + 1));
    let changed = false;
    for (const key of this.mounted)
      if (!kept.has(key)) {
        this.mounted.delete(key);
        changed = true;
      }
    let added = 0;
    const wanted = this.wanted();
    for (const key of wanted) {
      if (added >= batch) break;
      if (this.mounted.has(key)) continue;
      this.mounted.add(key);
      added += 1;
    }
    if (changed || added) this.emit();
    if (wanted.some((key) => !this.mounted.has(key))) this.schedule();
  };

  private emit() {
    for (const listener of this.listeners) listener();
  }
}

const VIEWABILITY: ViewabilityConfig = {
  // Any part of a row on screen counts; one that only flies past while scrolling doesn't.
  itemVisiblePercentThreshold: 1,
  minimumViewTime: 150,
};

/**
 * A `MenuWindow` for a `FlatList`, and the props that tell it what is on screen. Null, with no props, where the
 * system's menus aren't used (before iOS 26, Android, web).
 */
export function useMenuWindow<T>(data: readonly T[], keyOf: (item: T) => string, options: MenuWindowOptions) {
  const [menus] = useState(() => (nativeMenusAvailable ? new MenuWindow(options) : null));
  const keys = useRef<readonly string[]>([]);
  if (menus) {
    const next = data.map(keyOf);
    if (next.length !== keys.current.length || next.some((key, index) => key !== keys.current[index])) {
      keys.current = next;
      menus.setKeys(next);
    }
  }
  useEffect(() => () => menus?.dispose(), [menus]);
  // FlatList takes these once; they keep their identity.
  const [listProps] = useState(() =>
    menus
      ? {
          viewabilityConfig: VIEWABILITY,
          onViewableItemsChanged: ({ viewableItems }: { viewableItems: ViewToken[] }) =>
            menus.setVisible(viewableItems.flatMap((token) => (token.index == null ? [] : [token.index]))),
        }
      : {},
  );
  return { menus, listProps };
}

const never = () => () => {};

/** Whether this row's menu is created yet. Re-renders the row only when that changes. */
export function useMenuMounted(menus: MenuWindow | null, key: string) {
  return useSyncExternalStore(menus ? menus.subscribe : never, () => (menus ? menus.has(key) : false));
}
