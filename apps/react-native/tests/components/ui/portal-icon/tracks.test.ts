import { drawingFor, nextCue, splitFrame, type MotionName } from '@/components/ui/portal-icon/cues';
import { pathAt, scalarAt } from '@/components/ui/portal-icon/tracks';

const clips: [MotionName, number][] = [
  ['appearance', 36],
  ['compare', 122],
  ['queue', 43],
  ['gallery', 22],
  ['workflow', 24],
  ['continue', 22],
  ['shutter', 20],
];

function plate(name: MotionName, label: string) {
  const found = drawingFor(name).plates.find((p) => p.name === label);
  if (!found) throw new Error(label);
  return found;
}

it.each(clips)('%s keeps the source cadence, unique plates and a visible drawing between keys', (name, end) => {
  const drawing = drawingFor(name);
  expect(drawingFor(name)).toBe(drawing);
  expect(drawing).toMatchObject({ rate: 60, end });
  const layers = drawing.plates;
  expect(new Set(layers.map((layer) => layer.name)).size).toBe(layers.length);
  const issues = [];
  for (let frame = 0; frame <= end; frame += 0.5) {
    let visible = 0;
    for (const layer of layers) {
      const path = pathAt(layer.path, frame);
      const opacity = scalarAt(layer.opacity, frame);
      const width = layer.width;
      if (!path.startsWith('M') || /NaN|Infinity|undefined/.test(path) || !(width >= 0 && opacity >= 0 && opacity <= 1))
        issues.push([layer.name, frame]);
      if (opacity === 1 && width > 0) visible++;
    }
    if (!visible) issues.push(['blank', frame]);
  }
  expect(issues).toEqual([]);
});

it('keeps the split attached on the way back and separate from the compare button segment', () => {
  const line = plate('compare', 'Split');
  const inputs = [-1, 0, 0.5, 1, 3, 0.83, 0.4, NaN, Infinity];
  expect(inputs.map((input) => pathAt(line.path, splitFrame(input)).split(' ')[0])).toEqual([
    'M5.85',
    'M5.85',
    'M12',
    'M18.15',
    'M18.15',
    'M16.059',
    'M10.77',
    'M12',
    'M12',
  ]);
  for (const layer of drawingFor('compare').plates) expect(pathAt(layer.path, 50)).toBe(pathAt(layer.path, 101));
});

it('keeps the solar ring, system mark and star distinct at the three resting phases', () => {
  const light = plate('appearance', 'Bright core').opacity;
  const auto = plate('appearance', 'Auto day').opacity;
  const star = plate('appearance', 'Star').opacity;
  expect([0, 18, 36].map((frame) => [light, auto, star].map((track) => scalarAt(track, frame)))).toEqual([
    [0.16, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ]);
});

it('brings a second ticket behind the existing one without losing the front', () => {
  const next = plate('queue', 'Next ticket').opacity;
  expect(scalarAt(next, 23)).toBe(0);
  expect(scalarAt(next, 30)).toBeGreaterThan(0.4);
  expect(scalarAt(next, 43)).toBe(1);
  for (const frame of [0, 23, 26, 30, 34, 37, 43]) expect(scalarAt(plate('queue', 'Rim').opacity, frame)).toBe(1);
});

it('treats mounting, count restoration and key removal as silent changes', () => {
  const mount = nextCue('queue', { count: 2, eventKey: 'a' }, false);
  expect(mount).toMatchObject({ target: 23, snap: true });
  const refresh = nextCue('queue', { count: 5, eventKey: 'a' }, false, mount);
  expect(refresh).toEqual(mount);
  const clear = nextCue('queue', { count: 0 }, false, refresh);
  expect(clear).toEqual({ target: 0, lastKey: 'a', snap: true });
  expect(nextCue('queue', { count: 1, eventKey: 'a' }, false, clear)).toEqual(mount);
});

it('keeps a solid outline through the entire day to night handoff', () => {
  const edge = plate('appearance', 'Disc edge');
  expect(edge.width).toBeGreaterThan(0);
  for (let frame = 0; frame <= 36; frame += 0.5) expect(scalarAt(edge.opacity, frame)).toBe(1);
});

it('closes and reopens the six shutter blades, with no jump on the next exposure', () => {
  const layers = drawingFor('shutter').plates;
  const leaves = layers.filter((layer) => layer.name.startsWith('Leaf '));
  expect(leaves).toHaveLength(6);
  const ring = plate('shutter', 'Outer rail');
  expect(typeof ring.path).toBe('string');
  expect(ring.opacity).toBe(1);
  for (const leaf of leaves) {
    const distance = (frame: number) => {
      const [x, y] = pathAt(leaf.path, frame).slice(1).split('L')[0].split(' ').map(Number);
      return Math.hypot(x - 12, y - 12);
    };
    expect(distance(5)).toBeLessThan(distance(0));
    expect(distance(13)).toBeGreaterThan(distance(0));
    expect(pathAt(leaf.path, 20)).toBe(pathAt(leaf.path, 0));
  }
});
