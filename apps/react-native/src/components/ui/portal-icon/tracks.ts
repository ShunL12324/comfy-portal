// These single-layer Lottie files inherit the control foreground. Widths
// are fixed, while paths and opacity can move. Time is linear between keys;
// the drawing itself includes the easing, so do not ease it a second time.

type Point = [number, number];
type PathData = { v: Point[]; i: Point[]; o: Point[]; c: boolean };
type Property<T> = { a: 0; k: T } | { a: 1; k: { t: number; s: [T] }[] };
type Paint = { o: Property<number>; w?: { a: 0; k: number } };
export type Clip = {
  fr: number;
  op: number;
  layers: { shapes: { nm: string; it: [{ ks: Property<PathData> }, Paint, object] }[] }[];
};

type Stops = { times: number[]; values: number[] };
type Shape = { times: number[]; parts: string[]; values: number[][] };
export interface Plate {
  name: string;
  path: string | Shape;
  opacity: number | Stops;
  width: number;
}

function opacityOf(prop: Property<number>): number | Stops {
  if (prop.a === 0) return prop.k / 100;
  return { times: prop.k.map((key) => key.t), values: prop.k.map((key) => key.s[0] / 100) };
}

function coordinate(n: number) {
  'worklet';
  return Math.round(n * 1000) / 1000;
}

// Bake command letters and stationary coordinates into the strings once.
// Tangents are relative to their own vertex in Lottie, absolute in SVG.
function compilePath(property: Property<PathData>): string | Shape {
  const keys = property.a === 0 ? [{ t: 0, s: [property.k] }] : property.k;
  const paths = keys.map((key) => key.s[0]);
  const first = paths[0];
  const parts = ['M'];
  const values: number[][] = paths.map(() => []);
  function append(letter: string, point: number, tangent?: 'i' | 'o') {
    parts[parts.length - 1] += letter;
    for (let axis = 0; axis < 2; axis++) {
      if (axis) parts[parts.length - 1] += ' ';
      const column = paths.map((path) => coordinate(path.v[point][axis] + (tangent ? path[tangent][point][axis] : 0)));
      if (column.every((v) => v === column[0])) parts[parts.length - 1] += column[0];
      else {
        column.forEach((v, i) => values[i].push(v));
        parts.push('');
      }
    }
  }
  append('', 0);
  const count = first.v.length;
  for (let i = 1; i < count + Number(first.c); i++) {
    const next = i % count;
    const curved = paths.some((path) => path.o[i - 1].some(Boolean) || path.i[next].some(Boolean));
    if (curved) {
      append('C', i - 1, 'o');
      append(' ', next, 'i');
      append(' ', next);
    } else if (next !== 0) append('L', next);
  }
  if (first.c) parts[parts.length - 1] += 'Z';
  if (parts.length === 1) return parts[0];
  return { times: keys.map((key) => key.t), parts, values };
}

export function platesOf(clip: Clip): Plate[] {
  return clip.layers[0].shapes
    .slice()
    .reverse()
    .map(({ nm, it: [path, paint] }) => ({
      name: nm,
      opacity: opacityOf(paint.o),
      width: paint.w?.k ?? 0,
      path: compilePath(path.ks),
    }));
}

function interval(times: number[], frame: number) {
  'worklet';
  let i = 0;
  while (i < times.length - 2 && frame > times[i + 1]) i++;
  return i;
}

function fraction(times: number[], i: number, frame: number) {
  'worklet';
  return Math.max(0, Math.min(1, (frame - times[i]) / (times[i + 1] - times[i])));
}

export function scalarAt(track: number | Stops, frame: number): number {
  'worklet';
  if (typeof track === 'number') return track;
  const { times, values } = track;
  const i = interval(times, frame);
  return values[i] + (values[i + 1] - values[i]) * fraction(times, i, frame);
}

export function pathAt(path: string | Shape, frame: number): string {
  'worklet';
  if (typeof path === 'string') return path;
  const { times, parts, values } = path;
  const i = interval(times, frame);
  const t = fraction(times, i, frame);
  const from = values[i];
  const to = values[i + 1];
  let result = parts[0];
  for (let j = 0; j < from.length; j++) {
    result += coordinate(from[j] + (to[j] - from[j]) * t) + parts[j + 1];
  }
  return result;
}
