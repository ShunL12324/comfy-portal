import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { StyleSheet } from 'react-native';
import { withTiming } from 'react-native-reanimated';
import { ServerStatus } from '@/features/generation/components/generation-status-indicator';
import { designTokens as t } from '@/constants/design-tokens';

let mockReduced = false;
let mockUIQueue: (() => void)[] | undefined;
jest.mock('@/components/ui/design-system/use-motion-reduced', () => ({ useMotionReduced: () => mockReduced }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Press' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  useDesign: () => ({}),
  Copy: 'Copy',
  Row: 'Row',
  Status: 'Status',
}));
jest.mock('@/components/ui/rotating-spinner', () => ({ RotatingSpinner: 'Spinner' }));
jest.mock('react-native-worklets', () => ({ scheduleOnRN: jest.fn() }));
jest.mock('react-native-reanimated', () => {
  const { useRef } = jest.requireActual('react');
  const fade = { duration: () => fade, easing: () => fade, reduceMotion: () => fade };
  return {
    __esModule: true,
    default: { View: 'AnimatedView' },
    Easing: { bezier: () => () => 0 },
    ReduceMotion: { Never: 'never' },
    FadeIn: fade,
    FadeOut: fade,
    useSharedValue: (value: number) => {
      const ref = useRef(null);
      ref.current ??= {
        get: () => value,
        set: (next: number | { target: number }) => {
          // Hold a real ProgressTrack update midway. The next phase must replace that value immediately.
          const apply = () => {
            value = typeof next === 'number' ? next : (value + next.target) / 2;
          };
          if (mockUIQueue) mockUIQueue.push(apply);
          else apply();
        },
      };
      return ref.current;
    },
    useAnimatedStyle: (read: () => object) => ({ read }),
    withTiming: jest.fn((target: number) => ({ target })),
  };
});

let screen: ReactTestRenderer | undefined;
const run = (props: Partial<React.ComponentProps<typeof ServerStatus>> = {}) => {
  const node = (
    <ServerStatus
      runId="A"
      phase="generating"
      currentNodeId="57"
      generationProgress={{ value: 16, max: 20 }}
      downloadProgress={50}
      jobLabel="Job first"
      onPress={jest.fn()}
      currentNodeName="Sampler"
      outstanding={1}
      {...props}
    />
  );
  act(() => {
    if (screen) screen.update(node);
    else screen = create(node);
  });
  return screen!.root;
};
const track = () => screen!.root.findByProps({ accessibilityRole: 'progressbar' });
const fill = () => StyleSheet.flatten(track().findByType('AnimatedView' as any).props.style).read().transform[0].scaleX;
const texts = () => screen!.root.findAllByType('Copy' as any).map((item) => [item.props.children].flat().join(''));

afterEach(() => {
  act(() => screen?.unmount());
  screen = undefined;
  jest.clearAllMocks();
  mockReduced = false;
  mockUIQueue = undefined;
});

test('phase and details update in place, without leaving any native exit layers or waiting for timers', () => {
  const first = run({ nodeProgress: { completed: 1, total: 3 } });
  const title = first.findAllByType('Copy' as any)[0];
  expect(title.props.children).toBe('Generating');
  expect(texts()).toEqual(['Generating', 'Sampler', '#first', '80%']);
  expect(first.findAll((item) => !!item.props.exiting || !!item.props.entering)).toHaveLength(0);
  const bar = track();
  for (const phase of ['downloading', 'generating', 'downloading'] as const) {
    const current = run({ phase, nodeProgress: { completed: 2, total: 3 } });
    expect(current.findAllByType('Copy' as any)[0]).toBe(title);
    expect(current.findAll((item) => !!item.props.exiting || !!item.props.entering)).toHaveLength(0);
    expect(track()).toBe(bar);
    if (phase === 'downloading') {
      expect(title.props.children).toBe('Saving');
      expect(texts()).toEqual(['Saving', '#first', '50%']);
      expect(bar.props).toMatchObject({ accessibilityLabel: 'Saving output files', 'aria-valuenow': 50 });
    } else {
      expect(texts()).toEqual(['Generating', 'Sampler', '#first', '80%']);
      expect(bar.props).toMatchObject({ accessibilityLabel: 'Current node steps', 'aria-valuenow': 80 });
    }
  }
  run({ phase: 'idle' });
  expect(screen!.toJSON()).toBeNull();
});

test('only forward progress eases, a live motion preference change, next node, save and next job reset immediately', () => {
  mockReduced = true;
  run({ generationProgress: { value: 0, max: 20 } });
  expect(fill()).toBe(0);
  mockReduced = false;
  run();
  expect(fill()).toBeCloseTo(0.4);
  expect(track().props['aria-valuenow']).toBe(80);
  expect(withTiming).toHaveBeenLastCalledWith(0.8, expect.objectContaining({ duration: t.motion.taskProgress }));
  mockReduced = true;
  run();
  expect(fill()).toBe(0.8);
  mockReduced = false;
  run({ currentNodeId: '14', generationProgress: { value: 9, max: 10 } });
  expect(fill()).toBe(0.9);
  run({ phase: 'downloading', downloadProgress: 95 });
  expect(fill()).toBe(0.95);
  run({ runId: 'B', phase: 'downloading', downloadProgress: 99 });
  expect(fill()).toBe(0.99);
  run({ runId: 'B', phase: 'downloading', downloadProgress: 100 });
  expect(fill()).toBeCloseTo(0.995);
  expect(withTiming).toHaveBeenCalledTimes(2);
});

test.each([0, 35])('saving at %i%% paints its own first frame before queued UI writes run', (start) => {
  const action = run().findByProps({ testID: 'run-status' });
  const bar = track();
  const queued: (() => void)[] = [];
  mockUIQueue = queued;
  const flush = () => queued.splice(0).forEach((write) => write());

  run({ generationProgress: { value: 20, max: 20 } });
  expect(queued.length).toBeGreaterThan(0);
  expect(fill()).toBe(0.8);
  const saving = run({ phase: 'downloading', downloadProgress: start });
  expect(saving.findByProps({ testID: 'run-status' })).toBe(action);
  expect(track()).toBe(bar);
  expect(bar.props['aria-valuenow']).toBe(start);
  expect(texts()).toEqual(['Saving', '#first', start + '%']);
  expect(fill()).toBe(start / 100);
  flush();
  expect(fill()).toBe(start / 100);

  run({ phase: 'downloading', downloadProgress: 75 });
  flush();
  expect(fill()).toBeCloseTo((start / 100 + 0.75) / 2);
  run({ runId: 'B', phase: 'downloading', downloadProgress: 10 });
  expect(fill()).toBe(0.1);
  run({ runId: 'B', generationProgress: { value: 1, max: 20 } });
  expect(fill()).toBe(0.05);
  run({ runId: 'B', currentNodeId: '58', generationProgress: { value: 4, max: 20 } });
  expect(fill()).toBe(0.2);
  flush();
  expect(track()).toBe(bar);
  expect(fill()).toBe(0.2);
});

test('missing or invalid progress never reuses the previous value or claims completion', () => {
  mockReduced = true;
  run();
  for (const value of [
    { generationProgress: { value: 0, max: 0 } },
    { generationProgress: { value: NaN, max: 20 } },
    { phase: 'downloading' as const, downloadProgress: NaN },
  ]) {
    const now = run(value);
    expect(now.findAllByProps({ accessibilityRole: 'progressbar' })).toHaveLength(0);
    expect(now.findByProps({ testID: 'task-waiting' })).toBeTruthy();
    expect(texts().join(' ')).not.toMatch(/NaN|%|steps/);
  }
});
