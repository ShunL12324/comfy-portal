import type { ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { withTiming } from 'react-native-reanimated';
import { designTokens as t } from '@/constants/design-tokens';
import {
  ProgressTrack,
  ResultReveal,
  SelectionMotion,
  useMediaGridMotion,
  type GridMove,
} from '@/components/ui/design-system/interaction-motion';

let mockReduced = false;
let mockCompletion = 1;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/primitives', () => ({ useDesign: () => ({}) }));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  const { View: AnimatedView } = jest.requireActual('react-native');
  return {
    __esModule: true,
    default: { View: AnimatedView },
    Easing: { bezier: () => (x: number) => x },
    ReduceMotion: { Never: 'never' },
    // Keep animated style reads live. A timing can stop partway so the next interaction
    // must resume there or explicitly snap to the new state.
    useAnimatedStyle: (read: () => object) => ({ read }),
    withTiming: jest.fn((target: number) => ({ target })),
    useSharedValue: (initial: number) => {
      const ref = useRef(null);
      if (!ref.current) {
        let value = initial;
        ref.current = {
          get: () => value,
          set: (next: number | { target: number }) => {
            value = typeof next === 'number' ? next : value + (next.target - value) * mockCompletion;
          },
        };
      }
      return ref.current;
    },
  };
});

let tree: ReactTestRenderer | undefined;
function render(element: ReactElement) {
  act(() => {
    if (tree) tree.update(element);
    else tree = create(element);
  });
  return tree!.root;
}
function visual() {
  const styles = tree!.root.findAllByType(View).map((v) => StyleSheet.flatten(v.props.style));
  return styles.find((s) => s?.read).read();
}
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.clearAllMocks();
  mockReduced = false;
  mockCompletion = 1;
});

function grid(ids: string[], columns = 3, pitch = 110) {
  let lookup!: ReturnType<typeof useMediaGridMotion>;
  render(
    <Grid
      ids={ids}
      columns={columns}
      pitch={pitch}
      report={(moveFor) => {
        lookup = moveFor;
      }}
    />,
  );
  return lookup;
}
function Grid({
  ids,
  columns,
  pitch,
  report,
}: {
  ids: string[];
  columns: number;
  pitch: number;
  report: (fn: ReturnType<typeof useMediaGridMotion>) => void;
}) {
  report(useMediaGridMotion(ids, columns, pitch));
  return null;
}

test('after a deletion adjacent tiles slide and a row wrap only fades near the landing spot', () => {
  expect(grid(['a', 'b', 'c', 'd', 'e'])('b')).toBeUndefined();
  const moved = grid(['a', 'c', 'd', 'e']);
  expect(moved('a')).toBeUndefined();
  expect(moved('b')).toBeUndefined();
  expect(moved('c')).toEqual({ x: 110, y: 0, fade: false });
  expect(moved('d')).toEqual({ x: 0, y: t.layout.related, fade: true });
  expect(moved('e')).toEqual({ x: 110, y: 0, fade: false });
  expect(grid(['a', 'c', 'd', 'e'])).toBe(moved);
  expect(grid(['e'])('e')).toEqual({ x: 0, y: 110, fade: false });
});

test('four-column filtering, insertion, empty results and orientation changes use the latest grid', () => {
  grid(['a', 'b', 'c', 'd', 'e', 'f'], 4, 123.5);
  const filtered = grid(['b', 'd', 'e'], 4, 123.5);
  expect(filtered('b')?.x).toBe(123.5);
  expect(filtered('d')?.fade).toBe(true);
  const restored = grid(['a', 'b', 'c', 'd', 'e'], 4, 123.5);
  expect(restored('a')).toEqual({ x: 0, y: 0, fade: true });
  expect(restored('b')?.x).toBe(-123.5);
  expect(restored('e')?.y).toBe(-t.layout.related);
  expect(grid(['d', 'e'], 3, 119)('e')).toBeUndefined();
  expect(grid(['e'], 3, 117)('e')).toBeUndefined();
  grid([]);
  expect(grid(['e'])('e')).toBeUndefined();
  expect(grid(['e', 'a'], 3, NaN)('a')).toBeUndefined();
  expect(grid(['a'], 3, NaN)('a')).toBeUndefined();
});

const tile = (selected: boolean, removing = false, itemKey = 'a', move?: GridMove) =>
  render(<SelectionMotion {...{ selected, removing, itemKey, move }} />);

test('a failed delete restores the selected tile, successful reuse drops its old selection', () => {
  tile(false);
  tile(true);
  const selectedScale = visual().transform[2].scale;
  expect(selectedScale).toBeLessThan(1);
  tile(true, true);
  expect(visual().opacity).toBeCloseTo(t.opacity.inert);
  expect(visual().transform[2].scale).toBeLessThan(selectedScale);
  tile(true);
  expect(visual().opacity).toBe(1);
  expect(visual().transform[2].scale).toBe(selectedScale);
  tile(true, true);
  tile(false, false, 'b');
  expect(visual().transform[2].scale).toBe(1);
  expect(visual().opacity).toBe(1);
  expect(withTiming).toHaveBeenCalledTimes(4);
});

test('recycling offscreen cells never replays a move, a live reduction stops both motion channels', () => {
  const move = { x: 120, y: 0, fade: false };
  tile(false, false, 'a', move);
  expect(withTiming).not.toHaveBeenCalled();
  mockCompletion = 0.5;
  const wrapped = { x: 0, y: 8, fade: true };
  tile(false, false, 'c', wrapped);
  expect(visual().transform[1].translateY).toBe(4);
  expect(visual().opacity).toBe(0);
  tile(true, false, 'c', wrapped);
  expect(withTiming).toHaveBeenCalledTimes(2);
  mockReduced = true;
  tile(true, false, 'c', wrapped);
  expect(visual()).toEqual({ opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 0.94 }] });
  mockReduced = false;
  tile(true, false, 'c', wrapped);
  expect(withTiming).toHaveBeenCalledTimes(2);
});

test('a wrapping photo waits for the outgoing photo, while neighbours can already move', () => {
  mockCompletion = 0.5;
  tile(false);
  tile(false, false, 'b', { x: 116, y: 0, fade: false });
  expect(visual().transform[0].translateX).toBe(58);
  expect(visual().opacity).toBe(1);
  tile(false, false, 'c', { x: 0, y: 8, fade: true });
  expect(visual().opacity).toBe(0);
  mockCompletion = 0.75;
  tile(false, false, 'd', { x: 0, y: 8, fade: true });
  expect(visual().opacity).toBe(0.5);
  tile(false, false, 'e');
  expect(visual().opacity).toBe(1);
  expect(visual().transform[1].translateY).toBe(0);
});

const progress = (value: number, phaseKey = 'node-57') =>
  render(<ProgressTrack label="Current node steps" value={value} phaseKey={phaseKey} />).findByProps({
    accessibilityRole: 'progressbar',
  });

test('updates resume mid-flight with immediate accessible values, resets and phase changes snap', () => {
  mockCompletion = 0.5;
  progress(0.2);
  const current = progress(0.6);
  expect(current.props.accessibilityLabel).toBe('Current node steps');
  expect(current.props).toMatchObject({ 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': 60 });
  expect(visual().transform[0].scaleX).toBeCloseTo(0.4);
  progress(0.8);
  expect(visual().transform[0].scaleX).toBeCloseTo(0.6);
  progress(0.8);
  progress(0.1);
  expect(visual().transform[0].scaleX).toBe(0.1);
  progress(0.75, 'saving');
  expect(visual().transform[0].scaleX).toBe(0.75);
  expect(withTiming).toHaveBeenCalledTimes(2);
  expect(withTiming).toHaveBeenLastCalledWith(0.8, expect.objectContaining({ duration: t.motion.progress }));
});

test('running the same node in another task starts at its reported fraction, even if higher', () => {
  mockCompletion = 0.25;
  progress(0.1, 'job-a:57');
  progress(0.3, 'job-a:57');
  expect(visual().transform[0].scaleX).toBeCloseTo(0.15);
  progress(0.8, 'job-b:57');
  expect(visual().transform[0].scaleX).toBe(0.8);
  expect(withTiming).toHaveBeenCalledTimes(1);
});

test('invalid ratios stay in range, reduced motion immediately adopts the latest value', () => {
  mockCompletion = 0.25;
  progress(0);
  progress(0.5);
  mockReduced = true;
  progress(0.5);
  expect(visual().transform[0].scaleX).toBe(0.5);
  for (const [ratio, expected] of [
    [2, 1],
    [-1, 0],
    [NaN, 0],
    [Infinity, 0],
  ]) {
    expect(progress(ratio).props['aria-valuenow']).toBe(100 * expected);
    expect(visual().transform[0].scaleX).toBe(expected);
  }
  expect(withTiming).toHaveBeenCalledTimes(1);
});

test('only a new result is revealed, the child stays mounted, navigation and waiting cancel it', () => {
  mockCompletion = 0.5;
  function result(resultKey: number | null) {
    return render(
      <ResultReveal resultKey={resultKey}>
        <View testID="preview" />
      </ResultReveal>,
    ).findByProps({ testID: 'preview' });
  }
  const preview = result(10);
  result(null);
  expect(withTiming).not.toHaveBeenCalled();
  expect(result(11)).toBe(preview);
  result(11);
  expect(visual().transform[0].translateY).toBe(t.layout.related / 2);
  expect(withTiming).toHaveBeenCalledTimes(1);
  mockReduced = true;
  result(11);
  expect(visual().opacity).toBe(1);
  result(12);
  mockReduced = false;
  result(12);
  expect(withTiming).toHaveBeenCalledTimes(1);
  result(13);
  expect(withTiming).toHaveBeenCalledTimes(2);
  result(null);
  expect(visual().transform[0].translateY).toBe(0);
});

test('waiting and cancelling back to A is silent, only the next completed B plays once', () => {
  const show = (resultKey: string | null) => render(<ResultReveal resultKey={resultKey} />);
  show('file:///A.png');
  show(null);
  show('file:///A.png');
  expect(withTiming).not.toHaveBeenCalled();
  expect(visual().opacity).toBe(1);
  show(null);
  show('file:///B.png');
  show('file:///B.png');
  expect(withTiming).toHaveBeenCalledTimes(1);
  expect(withTiming).toHaveBeenCalledWith(0, expect.objectContaining({ duration: t.motion.enter }));
});
