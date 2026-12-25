import { withOpacity } from '@/utils/color';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet } from 'react-native';

/**
 * The backdrop of a bar floating over scrolling content: solid page colour
 * at the screen's edge, fading to clear towards the content, so what scrolls
 * under the bar dissolves instead of meeting a hard line. Fills its parent;
 * `solid` is how much of it, from the edge, stays fully opaque.
 */
export function EdgeFade({ edge, color, solid = 0.5 }: { edge: 'top' | 'bottom'; color: string; solid?: number }) {
  const colors = [color, color, withOpacity(color, 0)] as const;
  return (
    <LinearGradient
      pointerEvents="none"
      colors={edge === 'top' ? colors : ([...colors].reverse() as unknown as typeof colors)}
      locations={edge === 'top' ? [0, solid, 1] : [0, 1 - solid, 1]}
      style={StyleSheet.absoluteFill}
    />
  );
}
