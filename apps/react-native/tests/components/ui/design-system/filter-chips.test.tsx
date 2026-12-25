import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { ScrollView, View, StyleSheet } from 'react-native';
import { haptics } from '@/utils/haptics';
import { designColors, designTokens as t } from '@/constants/design-tokens';
import { FilterChips } from '@/components/ui/design-system/filter-chips';
import { Segments, Status } from '@/components/ui/design-system/primitives';
import { Pressable } from '@/components/ui/pressable';

let mockReduced = false;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/transition-view', () => ({ TransitionView: 'TransitionView' }));
jest.mock('@/components/ui/design-system/glass-surface', () => ({}));
jest.mock('@/components/ui/design-system/field-chrome', () => ({ fieldEdge: () => ({}) }));
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => 'dark' }));
jest.mock('@/utils/haptics', () => ({ haptics: { selection: jest.fn() } }));
jest.mock('@/components/ui/pressable', () => ({ Pressable: 'Pressable' }));
jest.mock('@/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('@/components/ui/view', () => ({ View: 'Box' }));
jest.mock('@/components/ui/radio', () => ({ RadioGroup: 'RadioGroup', Radio: 'Radio', RadioLabel: 'RadioLabel' }));
jest.mock('@/components/ui/heading', () => ({}));
jest.mock('@/components/ui/button', () => ({}));
jest.mock('@/components/ui/spinner', () => ({}));
jest.mock('@/components/ui/input', () => ({}));
jest.mock('@/components/ui/textarea', () => ({}));
jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: 'Svg',
  Defs: 'Defs',
  LinearGradient: 'LinearGradient',
  Rect: 'Rect',
  Stop: 'Stop',
}));
jest.mock('moti', () => ({ MotiView: 'Motion' }));
jest.mock('react-native-reanimated', () => ({
  ReduceMotion: { Always: 'always', Never: 'never' },
  Easing: { inOut: (v: unknown) => v, quad: 'quad' },
}));

let tree: ReactTestRenderer;
const options = [
  { label: 'All', value: 'all', count: 28 },
  { label: 'Images', value: 'images', count: 28 },
  { label: 'Videos', value: 'videos', count: 0 },
];
const onChange = jest.fn();
const render = (value = 'all', items = options) => (
  <FilterChips options={items} value={value} onChange={onChange} label="Media type" />
);
const thumb = () => tree.root.findByProps({ testID: 'selection-thumb' });
const labels = () => tree.root.findByProps({ testID: 'selection-labels' });
const chips = () => tree.root.findAllByType(Pressable);
const layout = (x: number, width: number) => ({ nativeEvent: { layout: { x, width, height: t.height.touch } } });
function mountFilters() {
  act(() => {
    tree = create(render());
  });
  act(() => {
    chips()[0].props.onLayout(layout(4, 77));
    chips()[1].props.onLayout(layout(89, 105));
    chips()[2].props.onLayout(layout(202, 109));
  });
}
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
  jest.clearAllMocks();
  mockReduced = false;
});

it('retargets the same selection and counter-translates its clipped lettering as the finger changes direction', () => {
  mountFilters();
  const original = thumb();
  const targets = chips();
  expect(targets).toHaveLength(3);
  expect(original.props).toMatchObject({
    pointerEvents: 'none',
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
    'aria-hidden': true,
    style: { overflow: 'hidden', backgroundColor: designColors.dark.choice },
  });
  expect(targets[2].props.accessibilityValue).toEqual({ text: '0' });
  for (const [i, x, width] of [
    [2, 202, 109],
    [1, 89, 105],
    [0, 4, 77],
  ]) {
    act(() => targets[i].props.onPress());
    expect(onChange).toHaveBeenLastCalledWith(options[i].value);
    act(() => tree.update(render(options[i].value)));
    expect(thumb()).toBe(original);
    expect(thumb().props.animate).toEqual({ translateX: x, width });
    expect(thumb().props.transition.duration).toBe(t.motion.select);
    expect(labels().props.animate).toEqual({ translateX: -x });
    expect(labels().props.transition).toEqual(thumb().props.transition);
    expect(chips()[i]).toBe(targets[i]);
    expect(chips()[i].props.accessibilityState.checked).toBe(true);
    expect(chips().filter((target) => target.props.accessibilityState.checked)).toHaveLength(1);
  }
  act(() => targets[0].props.onPress());
  expect(haptics.selection).toHaveBeenCalledTimes(3);
});

it('keeps the selected button and moves the highlight to its new geometry when counts or live motion change', () => {
  mountFilters();
  const original = chips()[2];
  const next = options.map((option) => ({ ...option, count: 1234 }));
  mockReduced = true;
  act(() => tree.update(render('videos', next)));
  act(() => original.props.onLayout(layout(237, 145)));
  expect(chips()[2]).toBe(original);
  expect(original.props.accessibilityValue).toEqual({ text: '1234' });
  expect(thumb().props.animate).toEqual({ translateX: 237, width: 145 });
  expect(labels().props.animate.translateX).toBe(-237);
  expect(thumb().props.transition.duration).toBe(0);
  mockReduced = false;
  act(() => tree.update(render('images')));
  expect(thumb().props.transition.duration).toBe(t.motion.select);
  expect(original.props.accessibilityState.checked).toBe(false);
});

function narrowFilters() {
  mountFilters();
  const track = tree.root.findAllByType(View).find((item) => item.props.accessibilityRole === 'radiogroup')!;
  const scroll = tree.root.findByType(ScrollView);
  const scrollTo = jest.spyOn(scroll.instance, 'scrollTo').mockImplementation(() => undefined);
  act(() => {
    track.props.onLayout(layout(0, 240));
    scroll.props.onContentSizeChange(315, 52);
  });
  return { scroll, scrollTo, track };
}

it('retargets before the first scroll event, corrects stale native movement and yields to a drag', () => {
  const { scroll, scrollTo } = narrowFilters();
  act(() => tree.update(render('videos')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 75, animated: true });
  // No intermediate onScroll. The native view may ignore a scroll to its current offset.
  act(() => tree.update(render('all')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  scrollTo.mockClear();
  act(() => scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 5 } } }));
  expect(scrollTo).toHaveBeenCalledWith({ x: 0, animated: false });

  act(() => tree.update(render('videos')));
  act(() => tree.update(render('all')));
  scrollTo.mockClear();
  act(() => {
    scroll.props.onScrollBeginDrag({ nativeEvent: { contentOffset: { x: 5 } } });
    scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 40 } } });
  });
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => chips()[0].props.onPress());
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: true });
});

function reverseBeforeFirstFrame() {
  const setup = narrowFilters();
  act(() => tree.update(render('videos')));
  act(() => tree.update(render('all')));
  setup.scrollTo.mockClear();
  const move = (x: number) => act(() => setup.scroll.props.onScroll({ nativeEvent: { contentOffset: { x } } }));
  move(0);
  move(0.5);
  expect(setup.scrollTo).not.toHaveBeenCalled();
  return { ...setup, move };
}

it('ignores early subpoint frames and interrupts only the first visible drift of a reversed scroll', () => {
  const { move, scrollTo } = reverseBeforeFirstFrame();
  move(5);
  expect(scrollTo).toHaveBeenCalledWith({ x: 0, animated: false });
  move(0);
  move(9);
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it.each(['drag', 'new option', 'rotation'])('releases a pending reversal on %s', (reason) => {
  const { move, scrollTo, scroll, track } = reverseBeforeFirstFrame();
  if (reason === 'drag') {
    act(() => scroll.props.onScrollBeginDrag({ nativeEvent: { contentOffset: { x: 0.5 } } }));
  } else if (reason === 'new option') {
    // Images also fits at x=0. Changing the choice still ends All's correction.
    act(() => tree.update(render('images')));
  } else {
    act(() => track.props.onLayout(layout(0, 380)));
  }
  move(5);
  expect(scrollTo).not.toHaveBeenCalled();
});

it('does not pin an ordinary nonanimated selection after it reaches its destination', () => {
  mockReduced = true;
  const { scroll, scrollTo } = narrowFilters();
  act(() => tree.update(render('videos')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 75, animated: false });
  scrollTo.mockClear();
  act(() => scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 75 } } }));
  act(() => scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 57 } } }));
  expect(scrollTo).not.toHaveBeenCalled();
});

it('settles the current selection when reduce motion changes before native scrolling is complete', () => {
  const { scroll, scrollTo } = narrowFilters();
  act(() => tree.update(render('videos')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 75, animated: true });
  act(() => scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 19 } } }));
  mockReduced = true;
  act(() => tree.update(render('videos')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 75, animated: false });
  act(() => tree.update(render('all')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  act(() => scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 0 } } }));
  mockReduced = false;
  act(() => tree.update(render('all')));
  expect(scrollTo).toHaveBeenCalledTimes(3);
});

it('reveals only a clipped option on a narrow viewport and clears its overflow cues after rotation', () => {
  const { scroll, scrollTo, track } = narrowFilters();
  expect(scrollTo).not.toHaveBeenCalled();
  act(() => tree.update(render('videos')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 75, animated: true });
  act(() => scroll.props.onScroll({ nativeEvent: { contentOffset: { x: 75 } } }));
  mockReduced = true;
  act(() => tree.update(render('all')));
  expect(scrollTo).toHaveBeenLastCalledWith({ x: 0, animated: false });
  act(() => track.props.onLayout(layout(0, 500)));
  for (const side of ['left', 'right']) {
    expect(tree.root.findByProps({ testID: 'filter-fade-' + side }).props.animate.opacity).toBe(0);
  }
});

it('avoids falsely selecting the first segment when a saved value is missing', () => {
  const segments = (value: string) => <Segments options={['Fixed', 'Random']} value={value} onChange={onChange} />;
  act(() => {
    tree = create(segments('old'));
  });
  const field = tree.root.findByProps({ testID: 'segment-track' }).parent!;
  act(() => field.props.onLayout(layout(0, 320)));
  expect(tree.root.findAllByProps({ testID: 'selection-thumb' })).toHaveLength(0);
  act(() => tree.update(segments('Random')));
  expect(thumb().props.animate).toEqual({ translateX: 161.5, width: 154.5 });
  expect(labels().props.animate.translateX).toBe(-161.5);
});

it('keeps the status readable while pausing and resuming the dot after a reduced launch', () => {
  const status = () => <Status state="busy" label="Running" />;
  mockReduced = true;
  act(() => {
    tree = create(status());
  });
  const dot = () => tree.root.findByType('Motion' as never);
  const original = dot();
  for (const reduced of [true, false, true]) {
    mockReduced = reduced;
    act(() => tree.update(status()));
    expect(dot()).toBe(original);
    expect(dot().props.transition).toMatchObject({
      loop: !reduced,
      reduceMotion: reduced ? 'always' : 'never',
      duration: reduced ? 0 : t.motion.breathe / 2,
    });
    expect(dot().props.animate.opacity).toBe(reduced ? 1 : t.opacity.disabled);
    expect(StyleSheet.flatten(dot().props.children.props.style).backgroundColor).toBe(designColors.dark.secondary);
    expect(JSON.stringify(tree.toJSON())).toContain('Running');
  }
});
