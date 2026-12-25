import { exposurePose, filmBoundary } from '@/features/generation/components/exposure-mask';
import { composition, pairPose, platePose, sectionPose } from '@/features/generation/components/run-composition';
jest.mock('react-native-reanimated', () => ({ Easing: { bezierFn: () => (x: number) => x } }));

const photo = { x: 21, y: 123, width: 360, height: 450 };
const compact = { x: 21, y: 129, width: 68, height: 85 };

test.each([true, false])('run rows never overlap in either direction (%s)', (reveal) => {
  for (const first of [false, true]) {
    const path = composition(photo, photo, !first, first, reveal);
    for (let tick = 0; tick <= path.duration; tick++) {
      const value = tick / path.duration;
      const old = sectionPose(value, path, 'create', 0);
      const next = sectionPose(value, path, 'results', 0);
      if (old.opacity * next.opacity !== 0) throw new Error('Both rows visible at ' + tick);
      const image = platePose(value, path, 'create'),
        second = platePose(value, path, 'results');
      if (!image.opacity && !second.opacity) throw new Error('Missing image at ' + tick);
      if (!first && image.opacity * second.opacity !== 0) throw new Error('Duplicated print at ' + tick);
    }
    expect(sectionPose(0, path, 'create', 3).opacity).toBe(1);
    expect(sectionPose(1, path, 'results', 2).opacity).toBe(1);
  }
});
test('small cover grows from its actual box, a scrolled source does not pretend to be centered', () => {
  expect(composition(compact, photo, false, true, true)).toMatchObject({
    kind: 'travel',
    compact: { x: -146, y: -176.5, scale: 68 / 360 },
  });
  expect(composition({ ...photo, y: -52 }, photo, true, false, true)).toMatchObject({
    kind: 'travel',
    compact: { x: 0, y: -175, scale: 1 },
  });
  expect(composition(undefined, photo, false, true, true).kind).toBe('reframe');
  expect(composition(photo, { ...photo, y: 125 }, true, false, false).kind).toBe('hold');
});
test('a new composition is shown as two intact prints with space between them at halfway', () => {
  const original = pairPose(0.5, -1),
    work = pairPose(0.5, 1);
  expect(original.scale).toBeCloseTo(0.453);
  expect(original.x + original.scale / 2).toBeLessThan(work.x - work.scale / 2);
  expect(pairPose(0, 1)).toMatchObject({ opacity: 1, scale: 1 });
  expect(pairPose(1, -1)).toMatchObject({ opacity: 0, scale: 0 });
});

test.each([false, true])(
  'registered image stays at its original coordinates on both sides of a turn, opening %s',
  (opening) => {
    for (let i = 1; i < 100; i++) {
      const p = i / 100;
      const shade = exposurePose(p, opening, false);
      const print = exposurePose(p, opening, true);
      const a = shade.transform[0],
        b = print.transform[0];
      if ('scale' in a && 'scale' in b) expect(a.scale * b.scale).toBeCloseTo(1);
      else if ('translateY' in a && 'translateY' in b)
        expect(parseFloat(a.translateY) + parseFloat(b.translateY)).toBeCloseTo(0);
      else throw Error('Mismatched exposure transforms');
    }
    for (const content of [true, false])
      expect(exposurePose(1, opening, content)).toEqual({ opacity: 1, borderRadius: 0, transform: [] });
  },
);

test('the second print never exposes the first along its top edge at the end of the turn', () => {
  for (let tick = 0; tick <= 100; tick++) {
    const { distance, scale } = filmBoundary(tick / 100);
    for (const edge of [-0.5, 0.5]) {
      const y = 0.5 + (edge - distance) / scale;
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(1);
      // Diagonal tilt of the alpha stops shifts each corner by up to .024.
      if (tick === 0) expect(y - 0.024).toBeGreaterThan(0.58);
      if (tick === 100) expect(y + 0.024).toBeLessThan(0.42);
    }
  }
});

test.each([true, false])('the same photo stays fully visible when the 393pt editor changes offset (%s)', (reveal) => {
  const editor = { x: 29, y: 120, width: 334.33, height: 418 };
  const results = { ...editor, y: 130.33 };
  const path = composition(editor, results, true, false, reveal);
  expect(path.kind).toBe('travel');
  const positions: number[] = [];
  for (let ms = 0; ms <= path.duration; ms++) {
    const p = reveal ? ms / path.duration : 1 - ms / path.duration;
    const a = platePose(p, path, 'create'),
      b = platePose(p, path, 'results');
    if (a.opacity + b.opacity !== 1 || a.opacity * b.opacity !== 0) throw new Error('Wrong print count at ' + ms);
    const live = a.opacity ? a : b;
    const dy = live.transform?.[1];
    positions.push((a.opacity ? editor.y : results.y) + (dy && 'translateY' in dy ? Number(dy.translateY) : 0));
  }
  expect(positions[0]).toBe(reveal ? editor.y : results.y);
  expect(positions.at(-1)).toBe(reveal ? results.y : editor.y);
  expect(Math.max(...positions.slice(1).map((v, i) => Math.abs(v - positions[i])))).toBeLessThan(0.1);
});
