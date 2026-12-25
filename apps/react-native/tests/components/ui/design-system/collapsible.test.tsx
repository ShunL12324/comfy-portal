import { createElement } from 'react';
import { View } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { advance, disclosure } from '../../../support/disclosure-motion';
import { withTiming } from 'react-native-reanimated';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { useRowTransitions } from '@/components/ui/design-system/motion';
import { Collapsible } from '@/components/ui/design-system/collapsible';

jest.mock('react-native-reanimated', () => {
  const builder = {
    duration: (duration: number) => ({
      easing: () => ({ reduceMotion: (setting: string) => ({ duration, setting }) }),
    }),
  };
  return {
    ...jest.requireActual('../../../support/disclosure-motion'),
    __esModule: true,
    FadeIn: builder,
    FadeOut: builder,
    LinearTransition: builder,
  };
});
jest.mock('@/components/ui/design-system/primitives', () => ({ useDesign: () => ({}) }));
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: jest.fn(() => false) }));
jest.mock('@/constants/icons', () => ({ ChevronRight: () => null }));

const section = (open: boolean) =>
  createElement(Collapsible, { open, testID: 'section' }, createElement(View, { testID: 'content' }));

test.each([0, 0.1])(
  'a late or early first frame cannot feed zero height back into the measurement (progress %s)',
  (fraction) => {
    let tree!: ReactTestRenderer;
    act(() => {
      tree = create(section(false));
    });
    expect(tree.root.findAllByProps({ testID: 'content' })).toHaveLength(0);
    act(() => tree.update(section(true)));
    const box = disclosure(tree.root);
    expect(box.height()).toBe(0);
    expect(box.body()).toMatchObject({ position: 'absolute', left: 0, right: 0 });
    advance(fraction);
    box.layout(120);
    expect(box.height()).toBe(120 * fraction);
    // A second pass, as when a neighbouring list cell lays out, must be independent of the frame.
    expect(box.body()).toMatchObject({ position: 'absolute', left: 0, right: 0 });
    box.layout(120);
    advance(1);
    expect(box.height()).toBe(120);
    box.layout(0);
    expect(box.height()).toBe(0);
    box.layout(150);
    expect(box.height()).toBe(150);
    act(() => tree.unmount());
  },
);

test('an initially open section lays out naturally and can remeasure even when fully closed', () => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(section(true));
  });
  const box = disclosure(tree.root);
  expect(box.height()).toBeUndefined();
  expect(box.body().position).toBeUndefined();
  box.layout(80);
  expect(box.body().position).toBe('absolute');
  expect(box.height()).toBe(80);
  act(() => tree.update(section(false)));
  advance(1);
  expect(box.height()).toBe(0);
  box.layout(96);
  expect(box.height()).toBe(0);
  act(() => tree.update(section(true)));
  advance(1);
  expect(box.height()).toBe(96);
  act(() => tree.unmount());
});

test('a live preference change cancels a transition without replay, later toggles work even after reduced startup', () => {
  jest.mocked(withTiming).mockClear();
  jest.mocked(useMotionReduced).mockReturnValue(true);
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(section(false));
  });
  act(() => tree.update(section(true)));
  const box = disclosure(tree.root);
  box.layout(110);
  expect(box.height()).toBe(110);
  expect(withTiming).not.toHaveBeenCalled();
  jest.mocked(useMotionReduced).mockReturnValue(false);
  act(() => tree.update(section(true)));
  expect(withTiming).not.toHaveBeenCalled();
  act(() => tree.update(section(false)));
  expect(withTiming).toHaveBeenCalledTimes(2);
  advance(0.5);
  expect(box.height()).toBe(55);
  expect(withTiming).toHaveBeenCalledWith(0, expect.objectContaining({ reduceMotion: 'never' }));
  act(() => tree.update(section(true)));
  expect(withTiming).toHaveBeenCalledTimes(4);
  jest.mocked(useMotionReduced).mockReturnValue(true);
  act(() => tree.update(section(false)));
  advance(1);
  expect(box.height()).toBe(0);
  expect(withTiming).toHaveBeenCalledTimes(4);
  expect(tree.root.findByProps({ pointerEvents: 'none' }).props.accessibilityElementsHidden).toBe(true);
  act(() => tree.unmount());
  jest.mocked(useMotionReduced).mockReturnValue(false);
});

const Row = (_props: { transitions: ReturnType<typeof useRowTransitions> }) => null;
const List = () => createElement(Row, { transitions: useRowTransitions() });

test('list updates keep stable transitions until the motion setting changes', () => {
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(createElement(List));
  });
  const current = () => tree.root.findByType(Row).props.transitions;
  const initial = current();
  act(() => tree.update(createElement(List)));
  expect(current()).toBe(initial);
  jest.mocked(useMotionReduced).mockReturnValue(true);
  act(() => tree.update(createElement(List)));
  expect(current()).toEqual({ layout: undefined, entering: undefined, exiting: undefined });
  jest.mocked(useMotionReduced).mockReturnValue(false);
  act(() => tree.update(createElement(List)));
  expect(current().layout).toMatchObject({ setting: 'never' });
  act(() => tree.unmount());
});
