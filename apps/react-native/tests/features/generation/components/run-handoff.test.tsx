import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { actionPose } from '@/features/generation/components/run-actions-motion';
import { entranceTiming } from '@/features/generation/components/run-entrance';
import { printWidth } from '@/features/generation/components/run-layout';
import { receiptRoute } from '@/features/generation/components/run-receipt';

jest.mock('react-native-worklets', () => ({}));
jest.mock('react-native-reanimated', () => ({}));
jest.mock('@/features/workflow/components/workflow-print', () => ({}));
jest.mock('@/components/ui/design-system/primitives', () => ({}));
jest.mock('@/components/ui/design-system/interaction-motion', () => ({}));

test('one copy owns each frame, even at the change of direction', () => {
  for (let i = -100; i <= 100; i++) {
    const current = actionPose(i / 100, false);
    const incoming = actionPose(i / 100, true);
    expect(current.opacity * incoming.opacity).toBe(0);
    const visible = i > 0 ? incoming : current;
    if (visible.opacity >= 0.9) expect(Math.abs(visible.transform[0].translateY)).toBeLessThanOrEqual(1.3001);
  }
});

test('receipt flies between actual centers in a translated panel and clears the right edge', () => {
  const flight = receiptRoute(
    { x: 100, y: 35, width: 402, height: 874 },
    { x: 305, y: 837, width: 22, height: 26 },
    { x: 402, y: 99, width: 44, height: 44 },
  );
  expect(flight).toEqual({ x: 216, y: 815, dx: 108, dy: -729, rail: 148 });
  expect(flight.x + flight.rail).toBeLessThanOrEqual(402 - 24);
});
test('editing and results agree on an aperture that leaves the action row in view', () => {
  expect(printWidth(402, 874, 91)).toBeGreaterThanOrEqual(360);
  expect(printWidth(393, 852, 93)).toBeCloseTo(334.4);
  expect(printWidth(320, 568, 20)).toBe(200);
  expect(printWidth(852, 393, 21)).toBeCloseTo(242.4);
});

test('contact captures the action and its work, not the position of the finger', async () => {
  const engaged = jest.fn(),
    execute = jest.fn();
  let allowed = true;
  let button!: ReturnType<typeof usePressTarget>;
  let tree!: ReactTestRenderer;
  function Tool({ target }: { target: string }) {
    button = usePressTarget(
      target,
      () => execute(target),
      () => allowed,
      engaged,
    );
    return null;
  }
  const change = (target: string) => act(() => tree.update(<Tool target={target} />));
  act(() => {
    tree = create(<Tool target="reuse:first" />);
  });
  button.onTouchStart();
  button.onPressIn();
  expect(engaged).toHaveBeenCalledTimes(1);
  change('generate');
  button.onPress?.();
  expect(execute).not.toHaveBeenCalled();
  allowed = false;
  button.onPressIn();
  allowed = true;
  button.onPress?.();
  expect(execute).not.toHaveBeenCalled();
  change('reuse:second');
  button.onPressIn();
  change('reuse:first');
  change('reuse:second');
  button.onPress?.();
  expect(execute).not.toHaveBeenCalled();
  button.onPressIn();
  button.onTouchEnd();
  button.onPress?.();
  expect(execute.mock.calls).toEqual([['reuse:second']]);
  button.onPressIn();
  button.onTouchCancel();
  await Promise.resolve();
  change('reuse:first');
  button.onPress?.();
  expect(execute.mock.calls).toEqual([['reuse:second'], ['reuse:first']]);
  const old = button.onPress;
  act(() => tree.unmount());
  old?.();
  expect(execute).toHaveBeenCalledTimes(2);
});

test('reveals the headline and controls after the travelling card has cleared their space', () => {
  expect(entranceTiming({ x: 200, y: 598, width: 170, height: 152 }, 852, true)).toEqual({
    labels: 251,
    rows: 255,
    footer: 65,
  });
  expect(entranceTiming({ x: 21, y: 297, width: 48, height: 48 }, 852, true).labels).toBe(60);
  expect(entranceTiming(undefined, 852, true)).toEqual({ labels: 60, rows: 100, footer: 0 });
});
