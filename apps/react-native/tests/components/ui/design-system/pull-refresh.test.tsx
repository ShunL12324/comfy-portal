import 'react-native-gesture-handler/jestSetup';
import { useState } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { withRepeat } from 'react-native-reanimated';
import { RefreshFlatList, RefreshScrollView } from '@/components/ui/design-system/pull-refresh';
import { PortraitRefreshArt } from '@/components/ui/design-system/portrait-refresh-art';

let mockFocused = true;
let mockReduced = false;
jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => mockFocused }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/portrait-refresh-art', () => ({ PortraitRefreshArt: () => null }));
jest.mock('@/components/ui/design-system/refresh-artwork-cycle', () => ({ nextRefreshArtwork: () => 1 }));
jest.mock('react-native-gesture-handler', () => ({
  Gesture: jest.requireActual('react-native-gesture-handler').Gesture,
  GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('react-native-reanimated', () => {
  const { useState } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View, ScrollView: View, FlatList: View, createAnimatedComponent: (node: unknown) => node },
    Easing: { inOut: jest.fn(), bezier: jest.fn(), cubic: jest.fn(), linear: jest.fn() },
    ReduceMotion: { Never: 'never' },
    cancelAnimation: jest.fn(),
    runOnJS: (callback: unknown) => callback,
    useSharedValue: (initial: unknown) =>
      useState(() => {
        let value = initial;
        return {
          get: () => value,
          set: (next: unknown) => {
            value = next;
          },
        };
      })[0],
    useAnimatedScrollHandler: (handlers: { onScroll: unknown }) => handlers.onScroll,
    useAnimatedStyle: (read: () => object) => ({ read }),
    withTiming: (target: number) => target,
    withRepeat: jest.fn(() => 0.5),
  };
});

let tree: ReactTestRenderer | undefined;
const refresh = jest.fn();
function Feed({ list, external }: { list?: boolean; external?: boolean }) {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState('cached');
  const onRefresh = async () => {
    setPending(true);
    try {
      setStatus(await refresh());
    } catch (error) {
      setStatus('failed');
      throw error;
    } finally {
      setPending(false);
    }
  };
  return (
    <>
      {list ? (
        <RefreshFlatList data={[]} renderItem={() => null} onRefresh={onRefresh} refreshing={external || pending} />
      ) : (
        <RefreshScrollView onRefresh={onRefresh} refreshing={external || pending} />
      )}
      <Text testID="status">{status}</Text>
    </>
  );
}
function render(list = false, external = false) {
  act(() => {
    const screen = <Feed list={list} external={external} />;
    if (tree) tree.update(screen);
    else tree = create(screen);
  });
}
const pull = () => tree!.root.findByProps({ testID: 'refresh-content' }).props.style[1].read().transform[0].translateY;
const picture = () => tree!.root.findByType(PortraitRefreshArt).props;
const status = () => tree!.root.findByProps({ testID: 'status' }).props.children;

// Use the real simultaneous gesture and its registered pan callbacks. Only native
// dispatch and the animation clock are replaced.
async function drag(success = true, translationY = 230) {
  const pan = tree!.root.findByType(GestureDetector).props.gesture.toGestureArray()[1];
  if (!pan.config.enabled) return;
  const handlers = pan.handlers;
  await act(async () => {
    let active = false;
    const touches = (y: number) => ({ allTouches: [{ absoluteX: 20, absoluteY: y }] });
    handlers.onTouchesDown(touches(0));
    handlers.onTouchesMove(touches(translationY), {
      activate: () => {
        active = true;
      },
      fail: () => {},
    });
    if (active) {
      handlers.onStart({});
      handlers.onUpdate({ translationY });
      handlers.onEnd({}, success);
    }
    handlers.onFinalize({}, active && success);
  });
}
function defer() {
  let resolve!: (data: string) => void;
  refresh.mockReturnValueOnce(
    new Promise<string>((done) => {
      resolve = done;
    }),
  );
  return async (data = 'updated') => act(async () => resolve(data));
}
beforeEach(() => {
  // Let React drain its microtasks normally. Only the refresh holds run on the fake clock.
  jest.useFakeTimers({ doNotFake: ['queueMicrotask', 'nextTick', 'setImmediate'] });
  mockReduced = false;
  mockFocused = true;
  refresh.mockReset().mockResolvedValue('updated');
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
  jest.useRealTimers();
});

test.each([false, true])(
  'an interrupted or short pull never starts work, one released pull starts one request (list=%s)',
  async (list) => {
    const finish = defer();
    render(list);
    await drag(false);
    await drag(true, 20);
    expect(refresh).not.toHaveBeenCalled();
    expect(pull()).toBe(0);
    await drag();
    await drag();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(withRepeat).toHaveBeenCalledTimes(1);
    expect(pull()).toBe(48);
    expect(status()).toBe('cached');
    await finish();
    expect(status()).toBe('updated');
    expect(picture().resolved.get()).toBe(0);
    act(() => jest.advanceTimersByTime(100));
    expect(picture().resolved.get()).toBe(1);
    expect(pull()).toBe(48);
    act(() => jest.advanceTimersByTime(760));
    expect(pull()).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  },
);

test('switching to reduced motion while pending keeps the actual request and its result, without a second cycle or any hold', async () => {
  const finish = defer();
  render();
  await drag();
  expect(picture().phase.get()).toBe(0.5);
  mockReduced = true;
  render();
  expect(picture().phase.get()).toBe(0);
  expect(picture().resolved.get()).toBe(1);
  await drag();
  expect(refresh).toHaveBeenCalledTimes(1);
  await finish('new server list');
  expect(status()).toBe('new server list');
  expect(pull()).toBe(0);
  expect(jest.getTimerCount()).toBe(0);
  await drag();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(withRepeat).toHaveBeenCalledTimes(1);
  mockReduced = false;
  render();
  await drag();
  expect(withRepeat).toHaveBeenCalledTimes(2);
});

test.each([30, 210, 680])(
  'reducing motion at %i ms drops old timers, leaving the next pull untouched',
  async (elapsed) => {
    render();
    await drag();
    act(() => jest.advanceTimersByTime(elapsed));
    mockReduced = true;
    render();
    expect(jest.getTimerCount()).toBe(0);
    expect(pull()).toBe(0);
    const finish = defer();
    await drag();
    act(() => jest.advanceTimersByTime(2000));
    expect(pull()).toBe(48);
    await finish();
    expect(pull()).toBe(0);
  },
);

test('blur and return cannot restart the pending animation or discard the result', async () => {
  const finish = defer();
  render();
  await drag();
  mockFocused = false;
  render();
  expect(pull()).toBe(0);
  mockFocused = true;
  render();
  await drag();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(withRepeat).toHaveBeenCalledTimes(1);
  await finish();
  expect(status()).toBe('updated');
  expect(pull()).toBe(0);
  expect(jest.getTimerCount()).toBe(0);
});

test('rejection leaves one page-owned failure state and allows an immediate retry', async () => {
  refresh.mockRejectedValueOnce(new Error('offline'));
  render();
  await drag();
  expect(status()).toBe('failed');
  expect(pull()).toBe(0);
  expect(jest.getTimerCount()).toBe(0);
  await drag();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(status()).toBe('updated');
});

test('a synchronous exception unlocks the next pull', async () => {
  refresh.mockImplementationOnce(() => {
    throw new Error('not connected');
  });
  act(() => {
    tree = create(<RefreshScrollView onRefresh={refresh} />);
  });
  await drag();
  expect(pull()).toBe(0);
  await drag();
  expect(refresh).toHaveBeenCalledTimes(2);
});

test('an externally refreshed list never calls the pull callback and follows the live preference', async () => {
  render(true, true);
  await drag();
  expect(refresh).not.toHaveBeenCalled();
  mockReduced = true;
  render(true, true);
  expect(picture().phase.get()).toBe(0);
  expect(picture().resolved.get()).toBe(1);
  render(true, false);
  expect(pull()).toBe(0);
  await drag();
  expect(refresh).toHaveBeenCalledTimes(1);
});

test('unmount discards completion of a delayed callback', async () => {
  const finish = defer();
  act(() => {
    tree = create(<RefreshScrollView onRefresh={refresh} />);
  });
  await drag();
  act(() => tree!.unmount());
  tree = undefined;
  await finish();
  expect(jest.getTimerCount()).toBe(0);
});
