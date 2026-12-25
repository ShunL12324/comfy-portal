import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { Appearance, Compare, Continue, GalleryStack, Queue, Shutter, Workflow } from '@/constants/icons';
import { designColors, designTokens as t } from '@/constants/design-tokens';

type Animation = { end: number; duration: number };
type Clock = { current: number; update?: Animation; get(): number; set(value: number | Animation): void };
let mockClock: Clock;
const mockMoves: { from: number; to: number; ms: number }[] = [];
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: jest.fn(() => false) }));
jest.mock('react-native-worklets', () => ({
  scheduleOnUI: (work: (...args: unknown[]) => void, ...args: unknown[]) => work(...args),
}));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual<typeof import('react')>('react');
  return {
    __esModule: true,
    default: { createAnimatedComponent: (component: unknown) => component },
    Easing: { linear: (t: number) => t },
    ReduceMotion: { Never: 'never' },
    useSharedValue(initial: number) {
      const ref = useRef<Clock | null>(null);
      if (!ref.current) {
        ref.current = {
          current: initial,
          get() {
            return this.current;
          },
          set(value: number | Animation) {
            if (typeof value === 'number') this.current = value;
            else {
              mockMoves.push({ from: this.current, to: value.end, ms: value.duration });
              this.update = value;
            }
          },
        };
        mockClock = ref.current;
      }
      return ref.current;
    },
    useDerivedValue: (get: () => number) => ({ get }),
    useAnimatedProps: (work: () => object) => work(),
    withTiming: (end: number, { duration }: { duration: number }) => ({ end, duration }),
    cancelAnimation: (clock: Clock) => {
      clock.update = undefined;
    },
  };
});

let tree: ReactTestRenderer | undefined;

function render(element: React.ReactElement) {
  act(() => {
    if (tree) tree.update(element);
    else tree = create(element);
  });
}
function advance(frame: number) {
  expect(mockClock.update).toBeDefined();
  mockClock.current = frame;
  if (mockClock.update?.end === frame) mockClock.update = undefined;
}

beforeEach(() => {
  mockMoves.length = 0;
  jest.mocked(useMotionReduced).mockReturnValue(false);
});
afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
});

it('plays only on acceptance, preserves the front on repeat and never replays a restored queue', () => {
  const queue = (count: number, key: string | null, theme: 'light' | 'dark' = 'light', mount = 'x') =>
    render(<Queue key={mount} size={t.icon.large} count={count} eventKey={key} color={designColors[theme].ink} />);
  queue(0, null);
  queue(0, null); // rejected
  expect(mockMoves).toEqual([]);
  queue(1, 'task A');
  advance(12);
  queue(1, 'task A', 'dark');
  expect(mockMoves).toHaveLength(1);
  queue(2, 'task B');
  expect(mockMoves.at(-1)).toMatchObject({ from: 12, to: 43 });
  advance(43);
  queue(3, 'task C');
  expect(mockMoves.at(-1)).toMatchObject({ from: 23, to: 43 });
  advance(43);
  queue(2, 'task C');
  queue(2, 'task C', 'light', 'y');
  expect(mockClock.get()).toBe(23);
  queue(0, null, 'light', 'y');
  expect(mockClock.get()).toBe(0);
  expect(mockMoves).toHaveLength(3);
});

it('the shutter follows a first visible file, not admission, another output, recovery or re-entry', () => {
  const display = (key: string | null, mount = 'a') => render(<Shutter key={mount} eventKey={key} />);
  display(null);
  display(null);
  display('first');
  advance(20);
  display('first');
  display('first', 'b');
  display(null, 'b');
  display('first', 'b');
  expect(mockMoves).toHaveLength(1);
  display('next', 'b');
  expect(mockMoves).toHaveLength(2);
});

it('reverses a changing phase from its current drawing, stops immediately and resumes without replaying', () => {
  const show = (mode: 'light' | 'system' | 'dark') => render(<Appearance mode={mode} />);
  show('light');
  show('dark');
  advance(13.5);
  show('light');
  expect(mockMoves).toEqual([
    { from: 0, to: 36, ms: 600 },
    { from: 13.5, to: 0, ms: 225 },
  ]);
  advance(9);
  jest.mocked(useMotionReduced).mockReturnValue(true);
  show('light');
  expect(mockClock.get()).toBe(0);
  expect(mockClock.update).toBeUndefined();
  show('system');
  expect(mockClock.get()).toBe(18);
  jest.mocked(useMotionReduced).mockReturnValue(false);
  show('system');
  expect(mockMoves).toHaveLength(2);
  show('dark');
  expect(mockMoves.at(-1)).toEqual({ from: 18, to: 36, ms: 300 });
});

it.each([
  ['Workflow', Workflow, 24],
  ['GalleryStack', GalleryStack, 22],
  ['Continue', Continue, 22],
] as const)('%s follows press, cancellation, commit, then a mid-flight reversal', (_, Glyph, end) => {
  const show = (active: boolean, pressed = false) => render(<Glyph active={active} pressed={pressed} />);
  show(false);
  show(false, true);
  advance(3);
  show(false);
  advance(1);
  show(true);
  advance(10);
  show(false);
  expect(mockMoves.map(({ from, to }) => [from, to])).toEqual([
    [0, 5],
    [3, 0],
    [1, end],
    [10, 0],
  ]);
});

it('a drag never runs a competing timeline, including when detaching the divider or reducing motion', () => {
  for (const split of [0.5, 0.84, 0.41, undefined]) render(<Compare split={split} />);
  jest.mocked(useMotionReduced).mockReturnValue(true);
  render(<Compare split={0.7} pressed />);
  expect(mockMoves).toEqual([]);
});

it('receipts under reduced motion update the stack and do not replay when motion resumes', () => {
  jest.mocked(useMotionReduced).mockReturnValue(true);
  render(<Queue eventKey={null} count={0} />);
  render(<Queue eventKey={0} count={1} />);
  expect(mockClock.get()).toBe(23);
  render(<Queue eventKey={1} count={2} />);
  expect(mockClock.get()).toBe(43);
  jest.mocked(useMotionReduced).mockReturnValue(false);
  render(<Queue eventKey={1} count={2} />);
  expect(mockMoves).toEqual([]);
});
