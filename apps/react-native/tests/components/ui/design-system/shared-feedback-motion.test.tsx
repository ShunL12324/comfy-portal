import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, AppState, Text, View, type AppStateStatus } from 'react-native';
import { MotiView } from 'moti';
import { designTokens as t } from '@/constants/design-tokens';
import { MenuCard } from '@/components/ui/design-system/popover-menu';
import { ProgressLine, Skeleton } from '@/components/ui/design-system/sheet-content';
import { TransitionView } from '@/components/ui/design-system/transition-view';
import { useDecorativeActive } from '@/components/ui/design-system/decorative-motion';

const mockTransitions = jest.fn();
let mockFocused = true;
jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => mockFocused }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Copy: jest.requireActual('react-native').Text,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({}));
jest.mock('@/components/ui/menu', () => ({}));
jest.mock('@/components/ui/portal', () => ({}));
jest.mock('@/components/ui/rotating-spinner', () => ({}));
jest.mock('@/utils/toast', () => ({}));
jest.mock('moti', () => ({
  MotiView: ({ children, transition }: { children?: React.ReactNode; transition: object }) => {
    mockTransitions(transition);
    return children ?? null;
  },
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: jest.requireActual('react-native').View },
  ReduceMotion: { Always: 'always', Never: 'never' },
  Easing: { inOut: jest.fn(), quad: jest.fn() },
  cubicBezier: jest.fn(),
  useReducedMotion: () => true,
}));

function Feedback({ progress, phase = 'first' }: { progress?: number; phase?: string }) {
  const moving = useDecorativeActive();
  return (
    <MenuCard from="below">
      <Text testID="label">Connection</Text>
      <View testID="decoration" accessibilityState={{ checked: moving }} />
      <Skeleton />
      <ProgressLine testID="task" state="running" label="Checking" progress={progress} resetKey={phase} />
    </MenuCard>
  );
}
const app: { addEventListener(event: 'change', handler: (state: AppStateStatus) => void): { remove(): void } } =
  AppState;
const system: {
  addEventListener(event: 'reduceMotionChanged', handler: (value: boolean) => void): { remove(): void };
} = AccessibilityInfo;
let tree: ReactTestRenderer;
let change: (reduced: boolean) => void;
let state: (value: AppStateStatus) => void;
const byId = (testID: string) => tree.root.findByProps({ testID });
const task = () => tree.root.findAllByType(View).find((node) => node.props.testID === 'task')!;
const moti = () => tree.root.findAllByType(MotiView);
const fill = () => tree.root.findByType(TransitionView);
const moving = () => byId('decoration').props.accessibilityState.checked;

beforeEach(async () => {
  mockFocused = true;
  jest.spyOn(system, 'addEventListener').mockImplementation((_event, handler) => {
    change = handler;
    return { remove: jest.fn() };
  });
  jest.spyOn(app, 'addEventListener').mockImplementation((_event, handler) => {
    state = handler;
    return { remove: jest.fn() };
  });
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
  await act(async () => {
    tree = create(<Feedback progress={0.2} />);
  });
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
  mockTransitions.mockClear();
});

test('an open menu, static skeleton and progress keep their content across settings changes and resume', async () => {
  const label = byId('label');
  const progress = task();
  const menu = moti()[0];
  expect(menu.props.from).toEqual({ opacity: 1, translateY: 0 });
  expect(
    moti()
      .slice(1)
      .map(({ props }) => props.animate.opacity),
  ).toEqual([1, 1]);
  expect(moving()).toBe(false);
  act(() => change(false));
  expect(moving()).toBe(true);
  expect(menu.props.from).toEqual({ opacity: 1, translateY: 0 });
  expect(
    moti()
      .slice(1)
      .map(({ props }) => props.transition.loop),
  ).toEqual([true, true]);
  expect(fill().props.transition.duration).toBe(t.motion.progress);
  const previousFill = fill();
  act(() => tree.update(<Feedback progress={0.54} />));
  expect(fill()).toBe(previousFill);

  let reply!: (value: boolean) => void;
  jest.mocked(AccessibilityInfo.isReduceMotionEnabled).mockReturnValueOnce(
    new Promise((resolve) => {
      reply = resolve;
    }),
  );
  act(() => state('inactive'));
  expect(moving()).toBe(false);
  expect(fill()).not.toBe(previousFill);
  act(() => state('background'));
  mockTransitions.mockClear();
  act(() => state('active'));
  act(() => tree.update(<Feedback progress={0.79} />));
  await act(async () => reply(true));
  expect(mockTransitions).toHaveBeenCalled();
  for (const [transition] of mockTransitions.mock.calls) {
    expect(transition).toMatchObject({ duration: 0, reduceMotion: 'always' });
    expect(transition.loop).toBeFalsy();
  }
  expect(byId('label')).toBe(label);
  expect(task()).toBe(progress);
  expect(progress.props).toMatchObject({
    accessibilityRole: 'progressbar',
    accessibilityLabel: 'Checking',
    'aria-valuemin': 0,
    'aria-valuemax': 100,
    'aria-valuenow': 79,
  });
  expect(fill().props.animate.width).toBe('79%');
  expect(fill().props.transition.duration).toBe(0);
  expect(moving()).toBe(false);
});

test('switching steps resets only the fill and losing focus pauses the decoration', () => {
  act(() => change(false));
  const firstFill = fill();
  const progress = task();
  mockFocused = false;
  act(() => tree.update(<Feedback progress={0.01} phase="second" />));
  expect(moving()).toBe(false);
  expect(task()).toBe(progress);
  expect(fill()).not.toBe(firstFill);
  expect(fill().props.animate.width).toBe('1%');
  mockFocused = true;
  act(() => tree.update(<Feedback phase="third" />));
  expect(moving()).toBe(true);
  expect(progress.props['aria-valuenow']).toBeUndefined();
  expect(tree.root.findAllByType(TransitionView)).toHaveLength(0);
});
