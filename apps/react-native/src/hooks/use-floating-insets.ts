import { createContext, useContext } from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** How far something floating over the content (the live bar on iOS 26) reaches in from each edge. */
export interface FloatingInsets {
  top: number;
  bottom: number;
}

const NONE: FloatingInsets = { top: 0, bottom: 0 };
const FloatingInsetsContext = createContext<FloatingInsets>(NONE);

/** Set by whatever floats over a screen, around the screen's content. */
export const FloatingInsetsProvider = FloatingInsetsContext.Provider;

/** What floats over this screen's content at each edge; 0 where nothing does. */
export function useFloatingInsets() {
  return useContext(FloatingInsetsContext);
}

/**
 * The room content leaves at an edge: what floats there, which already clears
 * the system's bars, or else the safe area. Where nothing floats this is the
 * safe area, as before.
 */
export function contentInsets(safe: FloatingInsets, floating: FloatingInsets): FloatingInsets {
  return { top: Math.max(safe.top, floating.top), bottom: Math.max(safe.bottom, floating.bottom) };
}

/** `contentInsets` for this screen: pad scroll content by these instead of the bare safe area. */
export function useContentInsets() {
  const safe = useSafeAreaInsets();
  return contentInsets(safe, useFloatingInsets());
}

/**
 * Scroll-view props that keep a page's scroll indicator between what floats at
 * its edges, as its content is padded by them. iOS's own safe-area adjustment
 * is turned off: these insets already include the status bar and home
 * indicator. Only iOS draws indicator insets.
 */
export function indicatorInsets(insets: FloatingInsets) {
  return {
    scrollIndicatorInsets: { top: insets.top, bottom: insets.bottom },
    automaticallyAdjustsScrollIndicatorInsets: false,
  };
}
