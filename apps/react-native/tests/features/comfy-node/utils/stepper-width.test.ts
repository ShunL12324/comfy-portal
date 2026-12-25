import { stepperMinWidth, stepperTarget } from '@/features/comfy-node/utils/stepper-width';

test('− and + keep each platform’s target', () => {
  expect(stepperTarget('ios')).toBe(44);
  expect(stepperTarget('android')).toBe(48);
});

test('the narrowest stepper counts both targets, the value column, the dividers and the edge', () => {
  // 44 + 64 + 44 + four 1-pt lines.
  expect(stepperMinWidth({ os: 'ios', value: '1024' })).toBe(156);
  // Android needs at least 160 before dividers and edges.
  expect(stepperMinWidth({ os: 'android', value: '1024' })).toBe(164);
});

test('long values and large text widen the value column, never below its minimum', () => {
  const regular = stepperMinWidth({ os: 'android', value: '16384' });
  const large = stepperMinWidth({ os: 'android', value: '16384', fontScale: 2 });
  expect(regular).toBe(164);
  expect(large).toBeGreaterThan(regular);
  expect(stepperMinWidth({ os: 'android', value: '16384', fontScale: 0.8 })).toBe(164);
});
