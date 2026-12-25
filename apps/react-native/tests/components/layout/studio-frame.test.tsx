import { CommonActions, StackRouter } from 'expo-router/react-navigation';
import { useEffect } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Home from '@/app/index';
import { StudioFrame } from '@/components/layout/studio-frame';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';

const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockSafe = { left: 32, right: 20, top: 24, bottom: 34 };
let mockSize = { width: 402, height: 874 };
let mockFloating = true;
jest.mock('expo-router', () => ({ useRouter: () => ({ push: mockPush, navigate: mockNavigate }) }));
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => mockSize,
}));
jest.mock('react-native-safe-area-context', () => {
  const React = jest.requireActual('react');
  const safe = React.createContext(null);
  return { SafeAreaInsetsContext: safe, useSafeAreaInsets: () => React.useContext(safe) ?? mockSafe };
});
jest.mock('@/features/workflow/components/studio-home', () => ({ StudioHome: 'StudioHome' }));
jest.mock('@/components/ui/design-system/glass', () => ({
  get floatingSurfaces() {
    return mockFloating;
  },
}));
jest.mock('@/components/ui/design-system/primitives', () => ({ Copy: 'Copy', useDesign: () => ({}) }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'PressSurface' }));
jest.mock('@/constants/icons', () => ({
  Box: 'Box',
  GalleryStack: 'GalleryStack',
  Server: 'Server',
  Settings: 'Settings',
  Workflow: 'Workflow',
}));
jest.mock('@/features/ai-assistant/components/agent-live-bar', () => ({ AgentLiveBar: 'LiveBar' }));

const mounted = jest.fn();
let tree: ReactTestRenderer | undefined;
const insets = jest.fn();
const current = () => insets.mock.calls.at(-1)![0];
function Probe() {
  const safe = useSafeAreaInsets();
  const room = useContentInsets();
  useEffect(() => {
    mounted();
  }, []);
  useEffect(() => {
    insets({ safe, room });
  });
  return <Home />;
}
function render(name = 'index') {
  const frame = (
    <StudioFrame route={{ name }}>
      <Probe />
    </StudioFrame>
  );
  act(() => {
    if (tree) tree.update(frame);
    else tree = create(frame);
  });
  return tree!.root;
}
function report(active: boolean) {
  act(() => {
    useAgentActivityStore
      .getState()
      .report(
        'new-chat',
        active ? { conversationId: 'new-chat', title: 'Studio', since: 9, line: 'Thinking', stop: jest.fn() } : null,
      );
  });
}
beforeEach(() => {
  mockSize = { width: 402, height: 874 };
  mockFloating = true;
  jest.clearAllMocks();
});
afterEach(() => {
  act(() => {
    tree?.unmount();
  });
  tree = undefined;
  report(false);
});
it('opens Studio without a drawer and retains its contents across phone rotation and split widths', () => {
  for (const [width, height, sidebar] of [
    [402, 874, false],
    [874, 402, false],
    [700, 900, false],
    [834, 1194, true],
    [1024, 700, true],
    [720, 950, false],
  ] as const) {
    mockSize = { width, height };
    const root = render();
    expect(root.findAllByType('StudioHome' as never)).toHaveLength(1);
    expect(!!root.findAllByProps({ testID: 'studio-sidebar' }).length).toBe(sidebar);
    expect(current().safe).toEqual({ ...mockSafe, left: sidebar ? 0 : mockSafe.left });
    expect(mounted).toHaveBeenCalledTimes(1);
  }
});
it.each(['index', 'servers', 'gallery', 'explore'])('keeps tablet destinations and marks only %s selected', (name) => {
  mockSize = { width: 1024, height: 768 };
  const root = render(name);
  const tabs = root.findAllByType('PressSurface' as never);
  expect(tabs).toHaveLength(5);
  expect(root.findByProps({ testID: 'studio-sidebar' }).props.style.height).toBe('100%');
  expect(root.findByProps({ testID: 'studio-sidebar' }).props.style.width).toBe(218 + mockSafe.left);
  expect(root.findByProps({ testID: 'studio-tab-settings' }).props.outerStyle).toEqual({ marginTop: 'auto' });
  expect(root.findAllByProps({ children: 'Comfy Portal' })).toHaveLength(1);
  expect(tabs.filter((t) => t.props.accessibilityState.selected).map((t) => t.props.testID)).toEqual([
    `studio-tab-${name}`,
  ]);
  root.findByProps({ testID: `studio-tab-${name}` }).props.onPress();
  expect(mockNavigate).not.toHaveBeenCalled();
  root.findByProps({ testID: 'studio-tab-settings' }).props.onPress();
  expect(mockNavigate).toHaveBeenCalledWith('/settings');
});
it.each(['agent', 'workflow/[serverId]', 'settings', 'templates/[id]'])(
  'leaves %s in charge of its own layout on iPad',
  (name) => {
    mockSize = { width: 1100, height: 840 };
    report(true);
    const root = render(name);
    expect(root.findAllByProps({ testID: 'studio-sidebar' })).toHaveLength(0);
    expect(root.findAllByType('LiveBar' as never)).toHaveLength(0);
    expect(current().safe).toEqual(mockSafe);
  },
);
it('measures the floating activity once, opens the running conversation by id and clears its inset at completion', () => {
  const root = render('gallery');
  expect(current().room.bottom).toBe(34);
  report(true);
  const live = root.findByType('LiveBar' as never);
  act(() => live.props.onLayout({ nativeEvent: { layout: { height: 96 } } }));
  expect(current().room.bottom).toBe(96);
  live.props.onOpen('new-chat');
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/agent', params: { conversationId: 'new-chat' } });
  report(false);
  expect(current().room.bottom).toBe(34);
  expect(root.findAllByType('LiveBar' as never)).toHaveLength(0);
  expect(mounted).toHaveBeenCalledTimes(1);
});
it('spends the bottom inset once when activity is in the normal flow', () => {
  mockFloating = false;
  const root = render();
  report(true);
  expect(root.findByType('LiveBar' as never).props.floating).toBe(false);
  expect(current().room.bottom).toBe(0);
  report(false);
  expect(current().room.bottom).toBe(34);
});
it('keeps the same settings route under environments, details and the assistant', () => {
  const stack = StackRouter({});
  const config = {
    routeNames: ['index', 'settings', 'explore', 'templates/[id]', 'agent'],
    routeParamList: {},
    routeGetIdList: {},
  };
  let state = stack.getInitialState(config);
  const dispatch = (action: ReturnType<typeof CommonActions.navigate> | ReturnType<typeof CommonActions.goBack>) => {
    const next = stack.getStateForAction(state, action, config)!;
    state = stack.getRehydratedState(next, config);
    return state.routes[state.index];
  };
  const visited = config.routeNames.slice(1).map((name) => dispatch(CommonActions.navigate(name)));
  visited.pop();
  for (const route of visited.reverse()) expect(dispatch(CommonActions.goBack()).key).toBe(route.key);
  expect(dispatch(CommonActions.goBack()).name).toBe('index');
});
