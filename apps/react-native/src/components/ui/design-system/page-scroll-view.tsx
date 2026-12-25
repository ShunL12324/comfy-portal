import { ScrollView, type ScrollViewProps } from 'react-native';
import { fillViewport } from './scroll-fill';

/**
 * A page's main scroll view. Its content container fills the viewport, so a
 * swipe anywhere on the page scrolls it, including the blank area under short
 * content (see `fillViewport`). Use `RefreshScrollView` when the page pulls to
 * refresh; it does the same.
 */
export function PageScrollView({ contentContainerStyle, ...props }: ScrollViewProps) {
  return <ScrollView {...props} contentContainerStyle={fillViewport(contentContainerStyle)} />;
}
