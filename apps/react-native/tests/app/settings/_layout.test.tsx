import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import Animated, { withTiming } from 'react-native-reanimated';
import { Stack } from 'expo-router';
import SettingsLayout from '@/app/settings/_layout';
import { AppToast, showToast } from '@/utils/toast';
import { toastQueue } from '@/utils/toast-queue';
import { enterSheetStack, resetSheetStack } from '@/components/ui/design-system/sheet-stack';
import { designTokens as t } from '@/constants/design-tokens';

let mockReduced = false;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/glass-surface', () => ({ floatingSurfaces: true, GlassSurface: 'Glass' }));
jest.mock('@/components/ui/icon', () => ({ Icon: 'Icon' }));
jest.mock('@/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('expo-router', () => ({ Stack: 'Stack' }));
jest.mock('expo-status-bar', () => ({ StatusBar: 'StatusBar' }));
jest.mock('@gorhom/bottom-sheet', () => ({ BottomSheetModalProvider: 'SheetProvider' }));
jest.mock('react-native-toast-message', () => ({}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: 'SafeAreaProvider',
  useSafeAreaInsets: () => ({ top: 62, bottom: 34 }),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => 'curve' },
  ReduceMotion: { Never: 'never' },
  useSharedValue(value: number) {
    return jest.requireActual('react').useRef({ value, set: jest.fn() }).current;
  },
  useAnimatedStyle: (style: () => unknown) => style(),
  interpolate: () => 0,
  withTiming: jest.fn((target: number) => target),
}));

let tree: ReactTestRenderer;
const page = (settings: boolean) => (
  <>
    {settings && <SettingsLayout />}
    <AppToast root />
  </>
);
const mount = (settings: boolean) => {
  act(() => {
    tree = create(page(settings));
  });
};
// Count native views, not both a memoised Pressable wrapper and the view it renders.
const alerts = () =>
  tree.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'alert');
const dismiss = () =>
  tree.root.find((node) => node.props?.accessibilityRole === 'alert' && typeof node.props.onPress === 'function').props
    .onPress;
const visibleIn = () => {
  const visible = alerts();
  expect(visible).toHaveLength(1);
  return tree.root.findAllByType(AppToast).find((host) => host.findAll((node) => node === visible[0]).length > 0);
};
const advance = (ms: number) => {
  act(() => {
    jest.advanceTimersByTime(ms);
  });
};
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockReduced = false;
});
afterEach(() => {
  act(() => tree.unmount());
  resetSheetStack();
  toastQueue.reset();
  jest.useRealTimers();
});

it.each([false, true])('shares the root toast host across settings and child routes (direct link %s)', (initial) => {
  mount(initial);
  const root = tree.root.findByType(AppToast);
  if (!initial) act(() => tree.update(page(true)));
  expect(tree.root.findAllByType(AppToast)).toHaveLength(1);
  expect(tree.root.findByType(AppToast)).toBe(root);
  act(() => showToast.error('Couldn’t open the link', 'Try again.'));
  expect(visibleIn()).toBe(root);
  expect(alerts()[0].props.accessibilityLabel).toBe('Couldn’t open the link. Try again.');
  const stalePress = dismiss();
  act(() => tree.update(page(false)));
  act(() => showToast.success('Saved'));
  act(stalePress);
  expect(visibleIn()).toBe(root);
  expect(alerts()[0].props.accessibilityLabel).toBe('Saved');
});

it('allows a native modal to temporarily take over the common toast host', () => {
  mount(true);
  act(() =>
    tree.update(
      <>
        {page(true)}
        <AppToast />
      </>,
    ),
  );
  act(() => showToast.info('Added'));
  expect(visibleIn()?.props.root).toBeUndefined();
  act(() => tree.update(page(true)));
  expect(alerts()).toHaveLength(0);
  act(() => showToast.success('Saved'));
  expect(visibleIn()?.props.root).toBe(true);
});

it('hands an undelivered result to the root even when closing and saving in the same update', () => {
  mount(true);
  act(() => {
    showToast.success('Saved');
    tree.update(page(false));
  });
  expect(visibleIn()?.props.root).toBe(true);
  expect(alerts()[0].props.accessibilityLabel).toBe('Saved');
});

it('does not restart a three-second lifetime on motion changes and hides the exiting alert from screen readers', () => {
  mount(true);
  enterSheetStack('key');
  act(() => showToast.info('Key ready'));
  const view = tree.root.findByType(Animated.View);
  expect(view.props.style).toContainEqual({ bottom: 0 });
  expect(withTiming).toHaveBeenCalledWith(
    1,
    expect.objectContaining({ duration: t.motion.enter, reduceMotion: 'never' }),
  );
  advance(1750);
  mockReduced = true;
  act(() => tree.update(page(true)));
  expect(tree.root.findByType(Stack).props.screenOptions.animation).toBe('none');
  advance(1000);
  mockReduced = false;
  act(() => tree.update(page(true)));
  expect(withTiming).toHaveBeenCalledTimes(1);
  advance(249);
  expect(alerts()).toHaveLength(1);
  advance(1);
  expect(alerts()).toHaveLength(0);
  expect(view.props).toMatchObject({
    pointerEvents: 'none',
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
    'aria-hidden': true,
  });
  expect(
    view.find((node) => typeof node.type === 'string' && node.props.accessibilityLabel === 'Key ready').props
      .accessible,
  ).toBe(false);
});

it('does not animate after a reduced launch until the next receipt after motion is enabled', () => {
  mockReduced = true;
  mount(true);
  act(() => showToast.success('Saved'));
  advance(2000);
  mockReduced = false;
  act(() => tree.update(page(true)));
  expect(withTiming).not.toHaveBeenCalled();
  act(() => showToast.success('Saved'));
  advance(1000);
  expect(alerts()).toHaveLength(1);
  act(dismiss());
  expect(withTiming).toHaveBeenCalledWith(0, expect.objectContaining({ reduceMotion: 'never' }));
  expect(alerts()).toHaveLength(0);
});
