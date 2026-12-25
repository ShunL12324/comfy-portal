import { useWindowDimensions } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';

export type DeviceLayout = 'compact' | 'regular' | 'expanded';

interface DeviceLayoutResult {
  /** Width class after reserving compact mode for short landscape windows. */
  layout: DeviceLayout;
  /** Whether the device is in landscape orientation */
  isLandscape: boolean;
  /** Enough room for an always-visible sidebar or a split editor. */
  isTabletWidth: boolean;
  /** Current window width */
  width: number;
  /** Current window height */
  height: number;
}

/**
 * Core hook for all responsive layout decisions.
 * Uses window width breakpoints (not Platform.isPad) so it works
 * correctly in iPad Split View / Slide Over modes.
 */
export function useDeviceLayout(): DeviceLayoutResult {
  const { width, height } = useWindowDimensions();

  // Rotating a phone must not switch navigation trees. A narrow iPad split pane also uses the phone layout.
  const isTabletWidth = width >= 768 && height >= 600;
  const layout: DeviceLayout = !isTabletWidth ? 'compact' : width >= 1024 ? 'expanded' : 'regular';

  return {
    layout,
    isLandscape: width > height,
    isTabletWidth,
    width,
    height,
  };
}

/** Use the window class, not the width of a column inside a split view. */
export function usePageGutter() {
  const { width, isTabletWidth } = useDeviceLayout();
  if (isTabletWidth) return t.layout.tabletGutter;
  return width < t.navigation.compactWidth ? t.layout.inset : t.layout.gutter;
}
