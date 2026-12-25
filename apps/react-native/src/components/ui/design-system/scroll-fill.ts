import type { StyleProp, ViewStyle } from 'react-native';

/**
 * Content-container style for a page's scroll view, so it fills the viewport
 * even when the content is shorter.
 *
 * Under Fabric on iOS, a touch below the content container hits the scroll
 * view's host view, not its inner UIScrollView, so the UIScrollView's pan
 * never sees it and a swipe in the blank lower half does nothing. Growing the
 * container to the viewport keeps every touch inside the UIScrollView, where
 * it drags and bounces like a touch on the content.
 *
 * Kept apart from the components so it can be tested without a renderer. The
 * caller's style comes last and can still override `flexGrow`.
 */
const FILL: ViewStyle = { flexGrow: 1 };

export function fillViewport(style?: StyleProp<ViewStyle>): StyleProp<ViewStyle> {
  return style ? [FILL, style] : FILL;
}
