import { aligned, relatedPrints } from '@/features/generation/components/print-structure';
import { Image } from 'expo-image';

jest.mock('expo-image', () => ({ Image: { loadAsync: jest.fn(), generateThumbhashAsync: jest.fn() } }));

// ThumbHash values sampled from three exposures of one print, three
// independent vertical prints, and a wide landscape in the local review set.
const series = [
  '8QcGDgKol8d3h/dXaHqIgZnIRG5QlQc=',
  '4icGFgKkqRd0iNc5Z3t4gKnbREswpAU=',
  'jdYFFgIYtweGeDiZaI12glipB3ZwYQc=',
];
const others = [
  'D0kKPgxxafiFeHiIh4Z4h4iHc29H93c=',
  'StcFFgJATamEWgnKdLQ4mJRnIEqB8jU=',
  'n1cJJgiBeAiHiIh4h3eHh4iIVIA1BHo=',
  'mzgOFQZ7d2+Id3dniIiHd5+/wPhJ',
];
const load = Image.loadAsync as jest.Mock;
const hash = Image.generateThumbhashAsync as jest.Mock;
afterEach(() => {
  jest.resetAllMocks();
  jest.useRealTimers();
});

test('exposures can change light but unrelated compositions retain two silhouettes in both directions', () => {
  for (const left of [...series, ...others]) {
    for (const right of [...series, ...others]) {
      if (left !== right) expect(aligned(left, right)).toBe(series.includes(left) && series.includes(right));
    }
    expect(aligned(left, '')).toBe(false);
    expect(aligned(left, left.slice(0, 12))).toBe(false);
  }
});

test('local matching releases both handles, including on an encoder error and on a different crop', async () => {
  const release = jest.fn();
  const pair = () => relatedPrints('file:///a.jpg', 'file:///b.jpg');
  load.mockResolvedValue({ width: 80, height: 100, release });
  hash.mockResolvedValueOnce(series[0]).mockResolvedValueOnce(series[1]);
  expect(await pair()).toBe(true);
  load.mockResolvedValueOnce({ width: 100, height: 80, release });
  hash.mockResolvedValue(series[1]);
  expect(await pair()).toBe(false);
  hash.mockRejectedValueOnce(Error('undecodable'));
  expect(await pair()).toBe(false);
  expect(release).toHaveBeenCalledTimes(6);
  expect(relatedPrints('https://test.invalid/a.jpg', 'file:///b.jpg')).toBeUndefined();
  expect(relatedPrints('file:///b.jpg', 'file:///b.jpg')).toBeUndefined();
  expect(load).toHaveBeenCalledTimes(6);
});

test('a delayed decoder cannot stall a user turn or change its decision later', async () => {
  jest.useFakeTimers();
  let finish!: (result: unknown) => void;
  const release = jest.fn();
  load
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue({ width: 80, height: 100, release });
  hash.mockResolvedValue(series[1]);
  const request = relatedPrints('file:///a.jpg', 'file:///b.jpg');
  jest.advanceTimersByTime(95);
  expect(await request).toBe(false);
  finish({ width: 80, height: 100, release });
  await jest.runAllTimersAsync();
  expect(await request).toBe(false);
  expect(release).toHaveBeenCalledTimes(2);
});
