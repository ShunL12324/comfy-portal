import 'react-native-gesture-handler/jestSetup';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { GestureDetector } from 'react-native-gesture-handler';
import { StyleSheet, View } from 'react-native';
import { RunPanel } from '@/features/comfy-node/components/node-display/run-panel';

let mockReduced = false;
let mockWidth = 402;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({ width: mockWidth, height: 874, fontScale: 1, scale: 3 }),
}));
let mockTicks = new Set<(fraction: number) => void>();
let mockPosted: (() => void)[] = [];
jest.mock('react-native-gesture-handler', () => ({
  Gesture: jest.requireActual('react-native-gesture-handler').Gesture,
  GestureDetector: ({ children }: any) => children,
}));
jest.mock('react-native-keyboard-controller', () => ({ KeyboardStickyView: 'Keyboard' }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ left: 0, right: 0 }) }));
jest.mock('@/hooks/use-floating-insets', () => ({ useContentInsets: () => ({ top: 59, bottom: 34 }) }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
  Action: 'Action',
  Title: 'Title',
}));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: 'Button' }));
jest.mock('@/constants/icons', () => ({ MessageCircle: 'Ask', ChevronLeft: 'Back' }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (fn: () => void) => mockPosted.push(fn) }));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  return {
    __esModule: true,
    default: {
      View: jest.requireActual('react-native').View,
      createAnimatedComponent: (component: unknown) => component,
    },
    Easing: { bezier: () => null },
    ReduceMotion: { Never: 'never' },
    useAnimatedStyle: (read: () => object) => ({ read }),
    cancelAnimation: (v: any) => v.stop(),
    withTiming: (target: number, options: any, done: (ok: boolean) => void) => ({ target, options, done }),
    useSharedValue: (initial: unknown) =>
      useState(() => {
        let value = initial;
        let active: ((fraction: number) => void) | undefined;
        const stop = () => {
          if (active) mockTicks.delete(active);
          active = undefined;
        };
        return {
          get: () => value,
          stop,
          set: (v: any) => {
            stop();
            if (typeof v !== 'object') {
              value = v;
              return;
            }
            const from = Number(value);
            active = (fraction: number) => {
              value = from + (v.target - from) * fraction;
              if (fraction === 1) {
                stop();
                v.done?.(true);
              }
            };
            mockTicks.add(active);
          },
        };
      })[0],
  };
});

const onClose = jest.fn();
const render = (page: object, extra = {}) => (
  <RunPanel visible page={page} heading={<View />} onClose={onClose} {...extra}>
    <View testID="input" />
  </RunPanel>
);
let ui: ReactTestRenderer;
const draw = (page: object, extra = {}) =>
  act(() => {
    ui = create(render(page, extra));
  });
const tick = (x: number) =>
  act(() => {
    [...mockTicks].forEach((t) => t(x));
  });
const flush = () =>
  act(() => {
    mockPosted.splice(0).forEach((fn) => fn());
  });
const pan = () => ui.root.findByType(GestureDetector).props.gesture;
const begin = () => act(() => pan().handlers.onBegin({}));
const drag = (translationY: number) => act(() => pan().handlers.onUpdate({ translationY }));
const release = (velocityY: number, success = true) => act(() => pan().handlers.onFinalize({ velocityY }, success));
const panel = () => StyleSheet.flatten(ui.root.findByProps({ testID: 'run-panel' }).props.style);
const y = () => panel().read().transform[0].translateY;
afterEach(() => {
  act(() => ui?.unmount());
  mockPosted = [];
  mockTicks.clear();
  mockReduced = false;
  jest.clearAllMocks();
});

test('the original editor catches a rebound, moves fourteen points with the finger and survives an interrupted drag', () => {
  draw({ id: '30:6' });
  const input = ui.root.findByProps({ testID: 'input' });
  expect(panel().top).toBeGreaterThan(59);
  tick(1);
  begin();
  drag(90);
  release(0);
  tick(0.25);
  expect(y()).toBeCloseTo(67.5);
  begin();
  drag(14);
  tick(0.8);
  expect(y()).toBeCloseTo(81.5);
  drag(200);
  release(900, false);
  tick(1);
  flush();
  expect(y()).toBe(0);
  expect(ui.root.findByProps({ testID: 'input' })).toBe(input);
  expect(onClose).not.toHaveBeenCalled();
  begin();
  drag(145);
  release(-600);
  tick(1);
  flush();
  expect(onClose).not.toHaveBeenCalled();
  begin();
  drag(158);
  release(0);
  tick(1);
  flush();
  expect(onClose).toHaveBeenCalledTimes(1);
});
test('receiving a close posted by an older editor cannot close its replacement', () => {
  const page = { id: '30:7' };
  draw({ id: '30:6' });
  tick(1);
  begin();
  drag(150);
  release(0);
  tick(1);
  expect(mockPosted).toHaveLength(1);
  act(() => ui.update(render(page)));
  flush();
  expect(onClose).not.toHaveBeenCalled();
  expect(y()).toBe(0);
  act(() => ui.root.findByProps({ testID: 'run-apply' }).props.onPress());
  mockReduced = true;
  act(() => ui.update(render(page)));
  tick(1);
  flush();
  expect(onClose).toHaveBeenCalledTimes(1);
});
test('reduced motion still follows a drag, a covered panel is inert and split layouts do not swipe down', () => {
  mockReduced = true;
  const page = { id: '5' };
  draw(page);
  expect(mockTicks.size).toBe(0);
  begin();
  drag(14);
  expect(y()).toBe(14);
  release(0);
  expect(y()).toBe(0);
  expect(ui.root.findByType('Keyboard' as never).props.offset.opened).toBe(22);
  act(() => ui.update(render(page, { covered: true })));
  expect(pan().config.enabled).toBe(false);
  expect(ui.root.findAllByProps({ testID: 'app-bar-back' })).toHaveLength(0);
  act(() => ui.update(render(page, { splitWidth: 380 })));
  expect(pan().config.enabled).toBe(false);
  expect(panel().width).toBe(380);
  expect(panel().top).toBe(59);
});

test('an inactive header pan finishing after a tap cannot interrupt the actual close', () => {
  const page = { id: '5' };
  draw(page);
  tick(1);
  begin();
  act(() => ui.root.findByProps({ testID: 'app-bar-back' }).props.onPress());
  release(0, false);
  tick(1);
  flush();
  expect(onClose).toHaveBeenCalledTimes(1);
});

test('a tablet panel sits over the work area next to the rail and restores the phone insets in split view', () => {
  const page = { id: '16' };
  draw(page);
  try {
    mockWidth = 1024;
    act(() => ui.update(render(page, { rail: 218 })));
    expect(panel()).toMatchObject({ left: 302, right: 84, top: 65 });
    expect(pan().config.enabled).toBe(true);
    act(() => ui.update(render(page, { rail: 218, covered: true })));
    const shade = ui.root.findByProps({ accessibilityViewIsModal: false });
    expect(StyleSheet.flatten(shade.props.style)).toMatchObject({ display: 'none' });
    mockWidth = 768;
    act(() => ui.update(render(page, { rail: 218 })));
    expect(panel()).toMatchObject({ left: 302, right: 84 });
  } finally {
    mockWidth = 402;
  }
  act(() => ui.update(render(page)));
  expect(panel()).toMatchObject({ left: 0, right: 0 });
});
