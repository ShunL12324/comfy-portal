import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, Animated, AppState, type AppStateStatus } from 'react-native';
import MaskedView from '@react-native-masked-view/masked-view';
import { MotiView } from 'moti';
import { ShimmerText } from '@/components/self-ui/shimmer-text';
import { Copy, Status, StatusDot } from '@/components/ui/design-system/primitives';
import { AgentLiveBar } from '@/features/ai-assistant/components/agent-live-bar';
import { ChatMessageBubble } from '@/features/ai-assistant/components/agent-chat/chat-message-bubble';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';

jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn() } }));
jest.mock('expo-router/react-navigation', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('@react-native-masked-view/masked-view', () => 'MaskedView');
jest.mock('expo-linear-gradient', () => ({ LinearGradient: 'Gradient' }));
jest.mock('react-native-enriched-markdown', () => ({}));
jest.mock('react-native-streamdown', () => ({}));
jest.mock('moti', () => ({ MotiView: 'Motion' }));
jest.mock('react-native-reanimated', () => ({
  useReducedMotion: () => false,
  ReduceMotion: { Always: 'always', Never: 'never' },
  Easing: { inOut: (v: unknown) => v, quad: 'quad' },
}));
jest.mock('@/constants/font-assets', () => ({ nativeFontName: (name: string) => name }));
jest.mock('@/constants/icons', () => ({ ArrowUpRight: 'ArrowUpRight' }));
jest.mock('@/store/theme', () => ({ useResolvedTheme: () => 'light' }));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/text', () => ({ Text: 'Text' }));
jest.mock('@/components/ui/heading', () => ({}));
jest.mock('@/components/ui/button', () => ({}));
jest.mock('@/components/ui/radio', () => ({}));
jest.mock('@/components/ui/input', () => ({}));
jest.mock('@/components/ui/textarea', () => ({}));
jest.mock('@/components/ui/spinner', () => ({}));
jest.mock('@/components/ui/rotating-spinner', () => ({}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Button' }));
jest.mock('@/components/ui/design-system/transition-view', () => ({}));
jest.mock('@/components/ui/design-system/collapsible', () => ({
  Collapsible: () => null,
  DisclosureChevron: () => null,
}));
jest.mock('@/components/ui/design-system/glass-surface', () => ({}));
jest.mock('@/components/ui/design-system/glass', () => ({}));
jest.mock('@/components/ui/design-system/edge-fade', () => ({}));
jest.mock('@/components/ui/design-system/live-dot', () => ({ LiveDot: () => null }));
jest.mock('@/features/ai-assistant/components/agent-chat/attachment-tiles', () => ({}));
jest.mock('@/features/ai-assistant/components/agent-chat/workflow-action', () => ({}));
jest.mock('@/features/keys/components/key-needed-card', () => ({}));
jest.mock('@/features/keys/utils/key-needed', () => ({}));

afterEach(() => {
  useAgentActivityStore.setState({ runs: {} });
  jest.restoreAllMocks();
});

test('both live labels and the busy state stay readable during a background settings change', async () => {
  const appInfo: { addEventListener(event: 'change', handler: (state: AppStateStatus) => void): { remove(): void } } =
    AppState;
  const app = jest.spyOn(appInfo, 'addEventListener').mockClear().mockReturnValue({ remove: jest.fn() });
  const read = jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockClear().mockResolvedValue(false);
  const loop = jest.spyOn(Animated, 'loop').mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    reset: jest.fn(),
  }));
  const line = 'Checking the selected server';
  const summary = 'Reading workflow details';
  useAgentActivityStore
    .getState()
    .report('a', { conversationId: 'a', title: 'Studio', line, since: 1, stop: jest.fn() });
  let tree!: ReactTestRenderer;
  await act(async () => {
    tree = create(
      <>
        <AgentLiveBar onOpen={jest.fn()} />
        <ChatMessageBubble
          message={{
            id: 'reply',
            role: 'assistant',
            parts: [
              {
                type: 'tool-bash',
                toolCallId: 'command',
                state: 'input-available',
                input: { short_description: summary },
              },
            ],
          }}
        />
        <Status state="busy" label="Running" />
      </>,
    );
  });
  const actualLabels = () => tree.root.findAllByType(ShimmerText).map((item) => item.findByType(Copy));
  const labels = actualLabels();
  const state = (next: AppStateStatus) => act(() => app.mock.calls[0][1](next));
  const verify = (animating: boolean) => {
    expect(tree.root.findAllByProps({ accessibilityLabel: 'The agent is working on “Studio”: ' + line })).toHaveLength(
      1,
    );
    expect(tree.root.findAllByProps({ accessibilityLabel: summary })).toHaveLength(1);
    expect(actualLabels().map((item) => item.props.children)).toEqual([line, summary]);
    expect(actualLabels()[0]).toBe(labels[0]);
    expect(actualLabels()[1]).toBe(labels[1]);
    const masks = tree.root.findAllByType(MaskedView);
    expect(masks).toHaveLength(animating ? 2 : 0);
    for (const mask of masks)
      expect(mask.props).toMatchObject({
        pointerEvents: 'none',
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
      });
    expect(tree.root.findByType(Status).findByType(Copy).props.children).toBe('Running');
    const dot = tree.root.findByType(StatusDot).findByType(MotiView);
    expect(dot.props.transition.loop).toBe(animating);
    if (!animating) expect(dot.props.animate.opacity).toBe(1);
  };
  act(() => {
    for (const label of labels) label.props.onLayout({ nativeEvent: { layout: { width: 190 } } });
  });
  verify(true);
  let resume!: (value: boolean) => void;
  read.mockReturnValueOnce(
    new Promise((resolve) => {
      resume = resolve;
    }),
  );
  state('inactive');
  state('background');
  verify(false);
  loop.mockClear();
  state('active');
  state('active');
  verify(false);
  await act(async () => resume(true));
  verify(false);
  expect(loop).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledTimes(2);
  state('background');
  await act(async () => app.mock.calls[0][1]('active'));
  verify(true);
  expect(loop).toHaveBeenCalledTimes(2);
  act(() => tree.unmount());
});
