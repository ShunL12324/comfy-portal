import { StyleSheet } from 'react-native';
import { fillViewport } from '@/components/ui/design-system/scroll-fill';

// A page's scroll content has to reach the bottom of the viewport: under
// Fabric on iOS a swipe that starts below the content container never reaches
// the UIScrollView, so short pages could not be dragged from their blank half.
describe('fillViewport', () => {
  it('grows the content container to the viewport with no style given', () => {
    expect(StyleSheet.flatten(fillViewport())).toEqual({ flexGrow: 1 });
  });

  it('keeps the page padding and gaps', () => {
    expect(StyleSheet.flatten(fillViewport({ paddingHorizontal: 16, gap: 12 }))).toEqual({
      flexGrow: 1,
      paddingHorizontal: 16,
      gap: 12,
    });
  });

  it('lets the caller override the growth', () => {
    expect(StyleSheet.flatten(fillViewport({ flexGrow: 0 }))).toEqual({ flexGrow: 0 });
  });

  it('accepts style arrays', () => {
    expect(StyleSheet.flatten(fillViewport([{ paddingTop: 4 }, { paddingBottom: 8 }]))).toEqual({
      flexGrow: 1,
      paddingTop: 4,
      paddingBottom: 8,
    });
  });
});
