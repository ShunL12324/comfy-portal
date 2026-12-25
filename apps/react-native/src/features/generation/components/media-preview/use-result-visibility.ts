import { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

/**
 * The viewer owns the photo and reuse button from its first moving frame
 * through its last. Only the surrounding title and caption can fade, and
 * must be gone before the viewer controls arrive. All read the UI clock so
 * delaying a callback to React cannot leave two layers on screen.
 */
export function useResultVisibility(viewer: SharedValue<number> | undefined, layer: 'source' | 'chrome') {
  return useAnimatedStyle(() => {
    const progress = viewer?.get() ?? 0;
    return { opacity: layer === 'source' ? Number(progress <= 0) : Math.max(0, Math.min(1, (0.45 - progress) * 2.75)) };
  });
}
