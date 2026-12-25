import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, Pressable } from 'react-native';
import { UndoBar } from '@/components/ui/design-system/undo-bar';
import { useUndo } from '@/components/ui/design-system/use-undo';
import { designTokens as t } from '@/constants/design-tokens';

jest.mock('react-native-reanimated', () => {
  const fade = (kind: string) => ({
    duration: (duration: number) => ({
      duration,
      kind,
      delay() {
        return this;
      },
      easing() {
        return this;
      },
      reduceMotion(setting: string) {
        return { kind, duration, setting };
      },
    }),
  });
  return {
    __esModule: true,
    default: { View: jest.requireActual('react-native').View },
    Easing: { bezier: () => (x: number) => x },
    ReduceMotion: { Never: 'never' },
    FadeIn: fade('enter'),
    FadeOut: fade('exit'),
    useReducedMotion: () => true,
  };
});
jest.mock('@/constants/icons', () => ({ RotateCcw: () => null }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
  Copy: jest.requireActual('react-native').Text,
  Action: ({ onPress }: { onPress: () => void }) =>
    jest
      .requireActual('react')
      .createElement(jest.requireActual('react-native').Pressable, { testID: 'undo-action', onPress }),
}));

// The Hidden list may reveal two different nodes with identical titles in quick succession.
function HiddenList({ restore }: { restore: (id: string) => void }) {
  const { offer, undo, current } = useUndo();
  return (
    <>
      {['57', '82'].map((key) => (
        <Pressable
          key={key}
          testID={'show-' + key}
          onPress={() => offer({ key, label: 'Showing KSampler', undo: () => restore(key) })}
        />
      ))}
      <UndoBar offer={current} onUndo={undo} />
    </>
  );
}

let tree: ReactTestRenderer;
let change: (reduced: boolean) => void;
const restore = jest.fn();
const events: {
  addEventListener(
    name: 'reduceMotionChanged' | 'screenReaderChanged',
    handler: (value: boolean) => void,
  ): { remove(): void };
} = AccessibilityInfo;
const press = (testID: string) => act(() => tree.root.findByProps({ testID }).props.onPress());
const bar = () => tree.root.findByProps({ testID: 'undo-bar' });
const announce = () => jest.mocked(AccessibilityInfo.announceForAccessibility);

beforeEach(async () => {
  jest.useFakeTimers();
  jest.spyOn(events, 'addEventListener').mockImplementation((name, callback) => {
    if (name === 'reduceMotionChanged') change = callback;
    return { remove: jest.fn() };
  });
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  jest
    .spyOn(AccessibilityInfo, 'announceForAccessibility')
    .mockClear()
    .mockImplementation(() => {});
  await act(async () => {
    tree = create(<HiddenList restore={restore} />);
  });
});
afterEach(() => {
  act(() => tree.unmount());
  restore.mockClear();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

test('same label, different node ids announce once each and only the most recent change is undone', () => {
  press('show-57');
  expect(announce()).toHaveBeenCalledTimes(1);
  const staleUndo = tree.root.findByProps({ testID: 'undo-action' }).props.onPress;
  press('show-82');
  expect(announce().mock.calls).toEqual([['Showing KSampler. Undo available.'], ['Showing KSampler. Undo available.']]);
  act(() => staleUndo());
  expect(restore).not.toHaveBeenCalled();
  press('undo-action');
  expect(restore.mock.calls).toEqual([['82']]);
  expect(tree.root.findAllByProps({ testID: 'undo-bar' })).toHaveLength(0);
});

test('live motion changes update the visible bar without announcing again or extending the five second window', () => {
  press('show-57');
  const current = bar();
  expect(current.props.entering).toBeUndefined();
  expect(current.props.exiting).toBeUndefined();
  act(() => jest.advanceTimersByTime(2000));
  act(() => change(false));
  expect(bar()).toBe(current);
  expect(bar().props.entering).toMatchObject({ kind: 'enter', duration: t.motion.fast, setting: 'never' });
  expect(bar().props.exiting).toMatchObject({ kind: 'exit', duration: t.motion.fast, setting: 'never' });
  act(() => jest.advanceTimersByTime(2000));
  act(() => change(true));
  expect(bar().props.entering).toBeUndefined();
  expect(bar().props.exiting).toBeUndefined();
  act(() => jest.advanceTimersByTime(999));
  expect(bar()).toBe(current);
  act(() => jest.advanceTimersByTime(1));
  expect(tree.root.findAllByProps({ testID: 'undo-bar' })).toHaveLength(0);
  expect(announce()).toHaveBeenCalledTimes(1);
  expect(restore).not.toHaveBeenCalled();
});
