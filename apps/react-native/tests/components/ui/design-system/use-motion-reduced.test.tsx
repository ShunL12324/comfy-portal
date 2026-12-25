import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, AppState, View, type AppStateStatus } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';

jest.mock('react-native-reanimated', () => ({ useReducedMotion: jest.fn(() => false) }));

const motionInfo: {
  addEventListener(event: 'reduceMotionChanged', handler: (value: boolean) => void): { remove(): void };
} = AccessibilityInfo;

function Consumer() {
  return <View accessibilityState={{ checked: useMotionReduced() }} />;
}

afterEach(() => {
  jest.restoreAllMocks();
  jest.mocked(useReducedMotion).mockReturnValue(false);
});

test('all mounted consumers track one subscription and an old snapshot cannot undo a change', async () => {
  let read!: (value: boolean) => void;
  const remove = jest.fn();
  // The test preset has already used AccessibilityInfo during native module setup.
  const listener = jest.spyOn(motionInfo, 'addEventListener').mockClear().mockReturnValue({ remove });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockReturnValue(
    new Promise((resolve) => {
      read = resolve;
    }),
  );
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(
      <>
        <Consumer />
        <Consumer />
      </>,
    );
  });
  const states = () => tree.root.findAllByType(View).map((v) => v.props.accessibilityState.checked);
  expect(states()).toEqual([false, false]);
  expect(listener.mock.calls.map(([name]) => name)).toEqual(['reduceMotionChanged']);
  const change = listener.mock.calls[0][1];
  act(() => change(true));
  expect(states()).toEqual([true, true]);
  await act(async () => read(false));
  expect(states()).toEqual([true, true]);
  act(() => change(false));
  expect(states()).toEqual([false, false]);
  act(() => tree.update(<Consumer />));
  expect(remove).not.toHaveBeenCalled();
  act(() => tree.unmount());
  expect(remove).toHaveBeenCalledTimes(1);
});

test('a change while nothing was mounted is picked up without restarting the app', async () => {
  let stale!: (value: boolean) => void;
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        stale = resolve;
      }),
    )
    .mockResolvedValueOnce(true);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<Consumer />);
  });
  act(() => tree.unmount());
  act(() => {
    tree = create(<Consumer />);
  });
  // The original synchronous launch setting must not flash between subscriptions.
  expect(tree.root.findByType(View).props.accessibilityState.checked).toBe(true);
  await act(async () => stale(false));
  expect(tree.root.findByType(View).props.accessibilityState.checked).toBe(true);
  act(() => tree.unmount());
});

test('a reduced launch does not pin consumers added after the user re-enables motion', async () => {
  jest.mocked(useReducedMotion).mockReturnValue(true);
  const listener = jest.spyOn(motionInfo, 'addEventListener').mockClear().mockReturnValue({ remove: jest.fn() });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(<Consumer />);
  });
  expect(tree.root.findByType(View).props.accessibilityState.checked).toBe(true);
  act(() => listener.mock.calls[0][1](false));
  expect(tree.root.findByType(View).props.accessibilityState.checked).toBe(false);
  act(() =>
    tree.update(
      <>
        <Consumer />
        <Consumer />
      </>,
    ),
  );
  expect(tree.root.findAllByType(View).map((v) => v.props.accessibilityState.checked)).toEqual([false, false]);
  act(() => tree.unmount());
});

const appInfo: {
  addEventListener(event: 'change', handler: (state: AppStateStatus) => void): { remove(): void };
} = AppState;

function watchPreference() {
  const remove = jest.fn();
  const app = jest.spyOn(appInfo, 'addEventListener').mockClear().mockReturnValue({ remove });
  const motion = jest.spyOn(motionInfo, 'addEventListener').mockClear().mockReturnValue({ remove });
  const read = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockClear().mockResolvedValue(false);
  let tree!: ReactTestRenderer;
  const render = async () => {
    await act(async () => {
      tree = create(
        <>
          <Consumer />
          <Consumer />
        </>,
      );
    });
  };
  const state = (value: AppStateStatus) => act(() => app.mock.calls[0][1](value));
  const change = (value: boolean) => act(() => motion.mock.calls[0][1](value));
  const check = (value: boolean) => {
    expect(tree.root.findAllByType(View).map((node) => node.props.accessibilityState.checked)).toEqual([value, value]);
  };
  const unmount = () => {
    act(() => tree.unmount());
    expect(remove).toHaveBeenCalledTimes(2);
  };
  return { read, render, state, change, check, unmount };
}

test('one read per resume, reversed replies and intervening settings events never restore a stale value', async () => {
  const { render, read, state, check, change, unmount } = watchPreference();
  await render();
  check(false);
  let earlier!: (value: boolean) => void;
  let later!: (value: boolean) => void;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      earlier = resolve;
    }),
  );
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      later = resolve;
    }),
  );
  state('inactive');
  check(true);
  state('background');
  change(false);
  check(true);
  state('active');
  state('active');
  check(true);
  state('background');
  state('active');
  check(true);
  expect(read).toHaveBeenCalledTimes(3);
  await act(async () => later(false));
  check(false);
  change(true);
  await act(async () => earlier(false));
  check(true);
  unmount();
});

test('a notification cancels the latest read, even if it agrees with the resting state', async () => {
  const { render, read, state, check, change, unmount } = watchPreference();
  await render();
  let reply!: (value: boolean) => void;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      reply = resolve;
    }),
  );
  state('background');
  state('active');
  change(true);
  await act(async () => reply(false));
  check(true);
  change(false);
  check(false);
  unmount();
});

test('a failed resume read stays still until a system notification or another successful resume', async () => {
  const { render, read, state, check, change, unmount } = watchPreference();
  await render();
  read.mockRejectedValueOnce(new Error('unavailable')).mockRejectedValueOnce(new Error('unavailable'));
  state('background');
  await act(async () => {
    state('active');
  });
  check(true);
  change(false);
  check(false);
  state('background');
  await act(async () => {
    state('active');
  });
  check(true);
  state('background');
  await act(async () => {
    state('active');
  });
  check(false);
  unmount();
});
