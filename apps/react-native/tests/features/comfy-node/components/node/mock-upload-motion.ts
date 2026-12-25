// Launch with Reduce Motion enabled. Act like Reanimated's startup snapshot stays
// true, and allow tests to change only the app's live subscription.
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: jest.fn(() => true) }));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  return {
    __esModule: true,
    default: { View: 'Progress' },
    ReduceMotion: { Never: 'never' },
    Easing: { bezier: jest.fn() },
    useReducedMotion: () => true,
    useAnimatedStyle: (read: () => object) => ({ read }),
    useSharedValue: (initial: number) =>
      useState(() => {
        let value = initial;
        return {
          get: () => value,
          set: (next: number) => {
            value = next;
          },
        };
      })[0],
    withTiming: jest.fn((next: number) => next),
  };
});

// Native cancellation and the server response have independent lifetimes.
export function delayedUpload() {
  let succeed!: (result: { name: string; previewUrl: string }) => void;
  let fail!: (error: Error) => void;
  let stopped!: () => void;
  let stopFailed!: (error: Error) => void;
  const promise = new Promise<{ name: string; previewUrl: string }>((resolve, reject) => {
    succeed = resolve;
    fail = reject;
  });
  const stop = new Promise<void>((resolve, reject) => {
    stopped = resolve;
    stopFailed = reject;
  });
  return { promise, succeed, fail, cancel: jest.fn(() => stop), stopped, stopFailed };
}
