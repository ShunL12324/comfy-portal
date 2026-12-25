import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AccessibilityInfo, Platform, type View } from 'react-native';
import { useHeadingFocus } from '@/components/ui/design-system/use-heading-focus';

const original = Platform.OS;

function Header({ name, delay }: { name: string; delay?: number }) {
  const ref = useHeadingFocus<View>(name, delay);
  return createElement('heading', { ref });
}

let tree: ReactTestRenderer | undefined;
const mount = (target: object, delay = 0) =>
  act(() => {
    tree = create(<Header name="Connections" delay={delay} />, { createNodeMock: () => target });
  });

beforeEach(() => {
  jest.useFakeTimers();
  jest
    .spyOn(AccessibilityInfo, 'setAccessibilityFocus')
    .mockClear()
    .mockImplementation(() => {});
});

afterEach(() => {
  act(() => tree?.unmount());
  tree = undefined;
  jest.useRealTimers();
  jest.restoreAllMocks();
  Platform.OS = original;
});

it.each(['ios', 'android'] as const)('uses native accessibility focus after presentation on %s', (os) => {
  Platform.OS = os;
  const host = { _nativeTag: 44 };
  mount(host, 250);
  jest.advanceTimersByTime(150);
  expect(AccessibilityInfo.setAccessibilityFocus).not.toHaveBeenCalled();
  jest.advanceTimersByTime(100);
  expect(AccessibilityInfo.setAccessibilityFocus).toHaveBeenCalledWith(44);
});

function heading() {
  return {
    ownerDocument: { activeElement: { matches: () => false } },
    isConnected: true,
    closest: jest.fn(),
    tabIndex: 0,
    focus: jest.fn(),
  };
}

it('addresses the Web heading directly on each new layer, outside the tab order', () => {
  Platform.OS = 'web';
  const target = heading();
  mount(target);
  expect(target.focus).toHaveBeenCalledWith({ preventScroll: true });
  expect(target.tabIndex).toBe(-1);
  act(() => tree?.update(<Header name="Models" />));
  expect(target.focus).toHaveBeenCalledTimes(2);
  act(() => tree?.update(<Header name="Models" />));
  expect(target.focus).toHaveBeenCalledTimes(2);
  expect(AccessibilityInfo.setAccessibilityFocus).not.toHaveBeenCalled();
});

it.each(['editing', 'changed', 'covered', 'disconnected', 'unmounted'])(
  'skips stale Web sheet focus when %s',
  (reason) => {
    Platform.OS = 'web';
    const target = heading();
    if (reason === 'editing') target.ownerDocument.activeElement.matches = () => true;
    mount(target, 250);
    if (reason === 'changed') target.ownerDocument.activeElement = { matches: () => false };
    if (reason === 'covered') target.closest.mockReturnValue({});
    if (reason === 'disconnected') target.isConnected = false;
    if (reason === 'unmounted') act(() => tree?.unmount());
    jest.runAllTimers();
    expect(target.focus).not.toHaveBeenCalled();
    expect(AccessibilityInfo.setAccessibilityFocus).not.toHaveBeenCalled();
  },
);
