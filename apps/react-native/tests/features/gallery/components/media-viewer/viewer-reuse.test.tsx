import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { SharedValue } from 'react-native-reanimated';
import { designColors } from '@/constants/design-tokens';
import { ViewerReuse } from '@/features/gallery/components/media-viewer/viewer-reuse';

let mockAnimate: () => void;
let mockPendingColors: (() => void)[] | undefined;
const mockMeasure = jest.fn();
jest.mock('@/features/gallery/components/media-viewer/transition-geometry', () => ({
  measureInWindow: (...args: unknown[]) => mockMeasure(...args),
}));
jest.mock('@/constants/icons', () => ({ Continue: 'Glyph' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: 'Caption',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.dark,
}));
jest.mock('react-native-worklets', () => ({
  scheduleOnRN: (fn: (...args: unknown[]) => void, ...args: unknown[]) => {
    if (mockPendingColors) mockPendingColors.push(() => fn(...args));
    else fn(...args);
  },
}));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    useAnimatedStyle: (read: () => unknown) => ({ read }),
    useAnimatedReaction: (read: () => boolean, react: (next: boolean, previous: boolean | null) => void) => {
      const last = useRef(null);
      mockAnimate = () => {
        const next = read();
        react(next, last.current);
        last.current = next;
      };
    },
  };
});

test('one button follows the measured image handoff in both directions without stretching the lettering', async () => {
  const source = { right: 20, bottom: 100, width: 192, height: 54 };
  let p = 0;
  const progress = { get: () => p } as SharedValue<number>;
  const press = jest.fn();
  let tree!: ReactTestRenderer;
  const node = (paired = true) => (
    <ViewerReuse
      narrow={false}
      mode="light"
      compact={false}
      origin={paired ? source : undefined}
      target={{ width: 162, height: 52 }}
      right={20}
      bottom={40}
      progress={progress}
      disabled={false}
      onPress={press}
    />
  );
  await act(async () => {
    tree = create(node());
  });
  const capsule = () => tree.root.findByProps({ testID: 'viewer-reuse-position' });
  const button = () => tree.root.findAllByProps({ testID: 'viewer-reuse-settings' }, { deep: false })[0];
  const read = () => capsule().props.style.read();
  const label = () => tree.root.findByType('Caption' as any);
  const lettering = () => label().parent!.props.style[1].read().transform;
  const progressTo = (next: number) =>
    act(() => {
      p = next;
      mockAnimate();
    });
  const first = button();
  progressTo(0);
  expect(read().transform.slice(0, 2)).toEqual([{ translateX: -15 }, { translateY: -61 }]);
  expect(label().props.style.color).toEqual(designColors.light.onSolid);
  expect(first.props.style({ pressed: false })[1].backgroundColor).toEqual(designColors.light.solid);
  for (const fraction of [0.25, 0.5, 1, 0.8, 0.25, 1]) {
    progressTo(fraction);
    const [x, y, sx, sy] = read().transform;
    expect(x.translateX).toBeCloseTo(-15 * (1 - fraction));
    expect(y.translateY).toBeCloseTo(-61 * (1 - fraction));
    expect(sx.scaleX * lettering()[0].scaleX).toBeCloseTo(1);
    expect(sy.scaleY * lettering()[1].scaleY).toBeCloseTo(1);
    expect(label().props.style.color).toEqual(fraction < 0.5 ? designColors.light.onSolid : designColors.dark.media);
    expect(button()).toBe(first);
  }
  // Deliver the halfway colour change after the finger has turned back.
  progressTo(0.2);
  mockPendingColors = [];
  try {
    progressTo(0.6);
    progressTo(0.18);
    expect(mockPendingColors).toHaveLength(2);
    for (const delayed of mockPendingColors) {
      act(delayed);
      expect(button().props.style({ pressed: false })[1].backgroundColor).toBe(designColors.light.solid);
      expect(label().props.style.color).toBe(designColors.light.onSolid);
    }
  } finally {
    mockPendingColors = undefined;
  }
  act(() => button().props.onPress());
  expect(press).toHaveBeenCalledTimes(1);
  act(() => tree.update(node(false)));
  expect(read().transform).toEqual([]);
  act(() => tree.unmount());
});

test.each([
  { name: 'normal', phases: [0, 0.01, 0.18, 0.574, 0.89, 1, 0.81, 0.48, 1, 0.01, 0] },
  { name: 'delayed measurement', phases: [0, 0.01, 0.18, 0.18, 0.574, 1, 0.52, 0.01, 0] },
  { name: 'early reversal', phases: [0, 0.01, 0.18, 0.18, 0.1044, 0.0348, 0.0058, 0] },
])(
  'Results keeps its laid-out right edge, width and single button from first step through return, $name',
  async ({ phases }) => {
    let p = 0;
    const progress = { get: () => p } as SharedValue<number>;
    const origin = { width: 196.672, height: 54, right: 20, bottom: 34 };
    const target = { width: 164.25, height: 52 };
    const onTargetLayout = jest.fn();
    const pending: ((rect: unknown) => void)[] = [];
    mockMeasure.mockClear().mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    let tree!: ReactTestRenderer;
    await act(async () => {
      tree = create(
        <ViewerReuse
          mode="light"
          paired
          origin={origin}
          target={target}
          onTargetLayout={onTargetLayout}
          progress={progress}
          compact={false}
          narrow={false}
          disabled={false}
          onPress={jest.fn()}
          right={20}
          bottom={42}
        />,
      );
    });
    const motion = tree.root.findByProps({ testID: 'viewer-reuse-position' });
    const layout = (width: number) => motion.parent!.props.onLayout({ nativeEvent: { layout: { width, height: 52 } } });
    act(() => {
      layout(0);
      layout(164.25);
    });
    expect(onTargetLayout.mock.calls).toEqual([[target]]);
    for (const step of phases) {
      if (p === 0.18 && step === p) {
        await act(async () => {
          for (const release of pending.splice(0)) release({ x: 185.328, y: 786, width: 196.672, height: 54 });
        });
      }
      act(() => {
        p = step;
        mockAnimate();
      });
      const {
        opacity,
        pointerEvents,
        transform: [x, y, sx, sy],
      } = motion.props.style.read();
      expect(opacity + Number(p === 0)).toBe(1);
      expect(pointerEvents).toBe(p >= 0.87 ? 'auto' : 'none');
      const width = target.width * sx.scaleX;
      const height = target.height * sy.scaleY;
      const centreX = 382 - target.width / 2 + x.translateX;
      const centreY = 806 + y.translateY;
      expect(width).toBeCloseTo(origin.width + (target.width - origin.width) * step, 5);
      expect(centreX + width / 2).toBeCloseTo(382, 5);
      expect(centreX - width / 2).toBeGreaterThan(177.33);
      expect(height).toBeCloseTo(54 - 2 * p);
      expect(centreY).toBeCloseTo(813 - 7 * p);
      const button = tree.root.findAllByProps({ testID: 'viewer-reuse-settings' }, { deep: false });
      expect(button).toHaveLength(1);
      expect(button[0].props.style({ pressed: false })[1].backgroundColor).toBe(
        p < 0.5 ? designColors.light.solid : designColors.dark.onMedia,
      );
    }
    // Results no longer asks either native ref for an async rectangle during opening.
    expect(mockMeasure).not.toHaveBeenCalled();
    act(() => tree.unmount());
  },
);
