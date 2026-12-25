/**
 * In-place receipts and the undo window as hooks: they read for their hold, a repeat restarts the hold, leaving
 * clears the timers, and running out never runs the undo.
 */
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AppState } from 'react-native';
import { useReceipt } from '@/components/ui/design-system/use-receipt';
import { useUndo } from '@/components/ui/design-system/use-undo';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

function mount<T>(hook: () => T) {
  const result: { current: T } = {} as { current: T };
  const Probe = () => {
    result.current = hook();
    return null;
  };
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(createElement(Probe));
  });
  return { result, tree };
}

test('a receipt reads for its hold, and a second success restarts it', () => {
  const { result, tree } = mount(() => useReceipt<string>());
  act(() => result.current.show('Copied'));
  expect(result.current.receipt).toBe('Copied');
  act(() => jest.advanceTimersByTime(1000));
  act(() => result.current.show('Copied'));
  act(() => jest.advanceTimersByTime(1499));
  expect(result.current.receipt).toBe('Copied');
  act(() => jest.advanceTimersByTime(1));
  expect(result.current.receipt).toBeUndefined();
  act(() => result.current.show('Copied'));
  act(() => tree.unmount());
  expect(jest.getTimerCount()).toBe(0);
});

test('the undo offer runs out after five seconds without undoing; Undo reverses only the latest change', () => {
  const { result, tree } = mount(() => useUndo());
  const first = jest.fn();
  const second = jest.fn();
  act(() => result.current.offer({ key: 'a', label: 'Hid A', undo: first }));
  act(() => jest.advanceTimersByTime(3000));
  act(() => result.current.offer({ key: 'b', label: 'Hid B', undo: second }));
  act(() => jest.advanceTimersByTime(4999));
  expect(result.current.current?.key).toBe('b');
  act(() => result.current.undo('a'));
  expect(first).not.toHaveBeenCalled();
  act(() => result.current.undo('b'));
  expect(second).toHaveBeenCalledTimes(1);
  expect(result.current.current).toBeUndefined();

  act(() => result.current.offer({ key: 'c', label: 'Hid C', undo: first }));
  act(() => jest.advanceTimersByTime(5000));
  expect(result.current.current).toBeUndefined();
  expect(first).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test('the undo window stops while the app is in the background', () => {
  const listeners: ((state: string) => void)[] = [];
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener: any) => {
    listeners.push(listener);
    return { remove: () => {} } as any;
  });
  const { result, tree } = mount(() => useUndo());
  act(() => result.current.offer({ key: 'a', label: 'Hid A', undo: jest.fn() }));
  act(() => jest.advanceTimersByTime(2000));
  act(() => listeners.forEach((listener) => listener('background')));
  act(() => jest.advanceTimersByTime(60_000));
  expect(result.current.current?.key).toBe('a');
  act(() => listeners.forEach((listener) => listener('active')));
  act(() => jest.advanceTimersByTime(2999));
  expect(result.current.current?.key).toBe('a');
  act(() => jest.advanceTimersByTime(1));
  expect(result.current.current).toBeUndefined();
  act(() => tree.unmount());
  spy.mockRestore();
});
