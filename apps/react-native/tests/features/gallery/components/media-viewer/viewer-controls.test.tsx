import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { act, create, type ReactTestRenderer, type ReactTestInstance } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { MediaViewer } from '@/features/gallery/components/media-viewer';
import { designColors } from '@/constants/design-tokens';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { CloseButton } from '@/components/ui/design-system/close-button';
import { GlassScope } from '@/components/ui/design-system/glass';
import { ViewerOverflowMenu } from '@/features/gallery/components/media-viewer/viewer-overflow-menu';

let mockFloating = true;
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => false }));
jest.mock('@/components/ui/design-system/glass', () => ({
  get floatingSurfaces() {
    return mockFloating;
  },
  GlassScope: ({ children }: any) => children,
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.dark,
  Action: () => null,
  Copy: () => null,
}));
jest.mock('@/components/ui/design-system/edge-fade', () => ({ EdgeFade: () => null }));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: () => null }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/features/gallery/components/media-viewer/viewer-details', () => ({ ViewerDetailsSheet: () => null }));
jest.mock('@/features/gallery/components/media-viewer/use-media-viewer-actions', () => ({
  useMediaViewerActions: () => ({ canShare: true, canSetThumbnail: true, busy: null }),
}));
jest.mock('@/features/gallery/components/media-viewer/viewer-overflow-menu', () => ({
  ViewerOverflowMenu: () => null,
}));
jest.mock('@/features/gallery/components/media-viewer/media-viewer-page', () => ({}));
jest.mock('@/features/gallery/components/media-viewer/viewer-tool', () => ({ ViewerToolLayer: () => null }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/utils/toast', () => ({ AppToast: () => null }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: ({ children }: any) => children }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: any) => children,
  useSafeAreaInsets: () => ({ top: 48, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('react-native-gesture-handler', () => ({
  GestureHandlerRootView: ({ children }: any) => children,
  Gesture: {
    Pan: () => {
      const pan: any = new Proxy({}, { get: () => () => pan });
      return pan;
    },
  },
}));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  Easing: { bezier: jest.fn() },
  useSharedValue: (value: unknown) => ({ get: () => value }),
  useDerivedValue: () => ({}),
  useAnimatedReaction: () => {},
  useAnimatedStyle: () => ({}),
}));

function backing(control: ReactTestInstance) {
  for (let node: ReactTestInstance | null = control; node; node = node.parent) {
    const color = StyleSheet.flatten(node.props.style)?.backgroundColor;
    if (color) return color;
  }
}

it.each([true, false])('backs every viewer control with an opaque dark surface (floating %s)', (floating) => {
  mockFloating = floating;
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <MediaViewer
        visible
        initialIndex={0}
        onClose={jest.fn()}
        onDelete={jest.fn()}
        items={[
          { kind: 'image', uri: 'light.jpg' },
          { kind: 'image', uri: 'dark.jpg' },
        ]}
      />,
    );
  });
  const actions = tree.root.findAllByType(Action);
  const stage = tree.root.findByType(GlassScope);
  expect(stage.props.mode).toBe('dark');
  expect(tree.root.findByType(BottomSheetModalProvider).findByType(GlassScope)).toBe(stage);
  expect(stage.findAllByType(BottomSheetModalProvider)).toHaveLength(0);
  expect(actions.map((node) => node.props.label)).toEqual(['Save to Photos', 'Share']);
  expect(tree.root.findByType(ViewerOverflowMenu).props.entries).toContainEqual(
    expect.objectContaining({ key: 'delete', destructive: true }),
  );
  for (const control of [
    ...actions,
    tree.root.findByType(ViewerOverflowMenu),
    tree.root.findByType(CloseButton),
    tree.root.findByType(Copy),
  ]) {
    expect([designColors.dark.overlay, designColors.dark.media]).toContain(backing(control));
  }
  act(() => tree.unmount());
});
