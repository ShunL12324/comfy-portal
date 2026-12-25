/** A press layer that nobody touched is never built: `touched` turns on with the first press and stays. */
import { createElement } from 'react';
import { act, create } from 'react-test-renderer';
import { usePressFeedback } from '@/components/ui/design-system/press-feedback';

jest.mock('react-native-reanimated', () => ({ useReducedMotion: () => false }));

test('the wash appears on the first press and the layer stays for its fade out', () => {
  let press!: ReturnType<typeof usePressFeedback>;
  const Probe = () => {
    press = usePressFeedback();
    return null;
  };
  act(() => {
    create(createElement(Probe));
  });
  expect(press.touched).toBe(false);
  expect(press.wash.opacity).toBe(0);
  act(() => press.onPressIn());
  expect(press.touched).toBe(true);
  expect(press.wash.opacity).toBeGreaterThan(0);
  expect(press.transition.duration).toBe(0);
  act(() => press.onPressOut());
  expect(press.touched).toBe(true);
  expect(press.wash.opacity).toBe(0);
  expect(press.transition.duration).toBeGreaterThan(0);
});
