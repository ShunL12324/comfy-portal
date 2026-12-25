import 'react-native-gesture-handler/jestSetup';
import { dragPair, printStyle, turnTo } from '@/features/generation/components/media-preview/print-strip';

jest.mock('react-native-reanimated', () => ({}));
jest.mock('react-native-worklets', () => ({}));
const pair = { left: 0, right: 1 };

test('both works use one motion path, and only the larger work is actionable', () => {
  const pose = (page: number, p: number) => printStyle(page, pair, p, false);
  for (let i = 0; i <= 100; i++) {
    const p = i / 100;
    const [a, b] = [pose(0, p), pose(1, p)];
    expect([a, b].filter((x) => x.pointerEvents === 'auto')).toHaveLength(1);
    expect(a.opacity).toBeCloseTo(pose(1, 1 - p).opacity);
    expect(a.pointerEvents === 'auto').toBe(p < 0.5);
    expect(Math.max(a.opacity, b.opacity)).toBe(1);
  }
  expect(pose(0, 0.5).transform[0]).toEqual({ translateX: `${-0.262 * 100}%` });
  expect(pose(1, 0.5).transform[2]).toEqual({ scale: expect.closeTo(0.453) });
  expect(pose(2, 1)).toMatchObject({ opacity: 0, pointerEvents: 'none' });
  expect(printStyle(1, pair, 0.49, true)).toMatchObject({ opacity: 0, transform: [] });
  expect(printStyle(1, pair, 0.5, true)).toMatchObject({ opacity: 1, transform: [] });
});
test('a long jump skips unrelated pages, reverses in place, and can hand the current work to another jump', () => {
  const jump = turnTo(pair, 1, 8);
  expect(jump).toEqual({ pair: { left: 1, right: 8 }, p: 0 });
  expect(turnTo(jump.pair, 0.73, 1)).toEqual({ pair: jump.pair, p: 0.73 });
  expect(turnTo(jump.pair, 0.73, 4)).toEqual({ pair: { left: 4, right: 8 }, p: 1 });
  expect(turnTo(jump.pair, 0.12, 4)).toEqual({ pair: { left: 1, right: 4 }, p: 0 });
});
test('a drag can take over, cross an edge, return and never expose missing work after deletion', () => {
  const start = { left: 1, right: 2 };
  expect(dragPair(start, 0.4, 0.45, 3).p).toBeCloseTo(0.85);
  expect(dragPair(start, 0.4, -0.6, 3)).toEqual({ pair, p: 0.8 });
  expect(dragPair(start, 0.4, 0, 3)).toEqual({ pair: start, p: 0.4 });
  expect(dragPair(start, 0.4, 0.95, 3).pair).toEqual({ left: 2, right: 3 });
  expect(dragPair(start, 0, 0.98, 1)).toEqual({ pair: start, p: 0 });
  expect(dragPair(pair, 0, -8, 1)).toEqual({ pair, p: 0 });
  expect(dragPair(pair, 1, 8, 1)).toEqual({ pair, p: 1 });
});

test('related prints stay fixed under one mask and only the visible subject receives presses', () => {
  for (const t of [0, 0.32, 0.5, 0.735, 1]) {
    const p = { left: 0, right: 1, related: true };
    const before = printStyle(0, p, t, false),
      after = printStyle(1, p, t, false);
    expect(before.transform).toEqual([]);
    expect(after.transform).toEqual([]);
    expect(before.opacity).toBe(Number(t < 1));
    expect(after.opacity).toBe(Number(t > 0));
    expect(before.pointerEvents === 'auto').toBe(t < 0.5);
    expect(after.pointerEvents === 'auto').toBe(t >= 0.5);
  }
});
