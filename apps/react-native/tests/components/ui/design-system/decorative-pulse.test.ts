import { breath } from '@/components/ui/design-system/decorative-pulse';

test('the breath goes out and back once a loop, easing in and out of each turn', () => {
  expect(breath(0)).toBe(0);
  expect(breath(0.5)).toBe(1);
  expect(breath(1)).toBe(0);
  // Halfway out is the curve's midpoint, and the way back mirrors the way out.
  expect(breath(0.25)).toBeCloseTo(0.5);
  expect(breath(0.1)).toBeCloseTo(breath(0.9));
  // Eased: slow away from rest, fast through the middle.
  expect(breath(0.05)).toBeLessThan(0.05);
  expect(breath(0.2)).toBeGreaterThan(0.25);
});
