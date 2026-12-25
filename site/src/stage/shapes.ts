import { BufferGeometry, ExtrudeGeometry, Float32BufferAttribute, Path, Shape, ShapeGeometry } from 'three';

/**
 * The stage is the app icon laid flat: a disc with four arcs that are open towards the viewer. One unit is a hundred
 * points of the icon. x goes right, y up, z towards the viewer. An angle starts at the viewer and turns to the right.
 */
export const CENTRE = 0.08;
export const OPENING = 35;
export const DISC = 4.12;
export const ARCS: [number, number][] = [
  [3.15, 3.46],
  [2.58, 2.89],
  [2.01, 2.32],
  [1.44, 1.75],
];
export const RAIL_HEIGHT = 0.16;

const rad = (degrees: number) => (degrees * Math.PI) / 180;

interface Mesh {
  position: number[];
  normal: number[];
  uv: number[];
  index: number[];
}
const mesh = (): Mesh => ({ position: [], normal: [], uv: [], index: [] });
function finish(m: Mesh) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(m.position, 3));
  g.setAttribute('normal', new Float32BufferAttribute(m.normal, 3));
  g.setAttribute('uv', new Float32BufferAttribute(m.uv, 2));
  g.setIndex(m.index);
  return g;
}

/** A closed outline (r, y) swept along the arc. Neighbouring edges that meet at a small angle share their normal. */
export function sweep(outline: [number, number][], from = OPENING, to = 360 - OPENING, segments = 220, caps = true) {
  const m = mesh();
  const n = outline.length;
  const edge = outline.map(([r0, y0], i) => {
    const [r1, y1] = outline[(i + 1) % n];
    const l = Math.hypot(r1 - r0, y1 - y0) || 1;
    return [-(y1 - y0) / l, (r1 - r0) / l];
  });
  const at = (i: number, other: number): [number, number] => {
    const a = edge[(i + n) % n];
    const b = edge[(other + n) % n];
    if (a[0] * b[0] + a[1] * b[1] < 0.8) return [a[0], a[1]];
    const l = Math.hypot(a[0] + b[0], a[1] + b[1]);
    return [(a[0] + b[0]) / l, (a[1] + b[1]) / l];
  };
  for (let e = 0; e < n; e++) {
    const start = m.position.length / 3;
    const ends = [
      [outline[e], at(e, e - 1)],
      [outline[(e + 1) % n], at(e, e + 1)],
    ] as const;
    for (let i = 0; i <= segments; i++) {
      const a = rad(from + ((to - from) * i) / segments);
      const s = Math.sin(a);
      const c = Math.cos(a);
      for (const [[r, y], [nr, ny]] of ends) {
        m.position.push(r * s, y, r * c);
        m.normal.push(nr * s, ny, nr * c);
        m.uv.push(i / segments, 0);
      }
    }
    for (let i = 0; i < segments; i++) {
      const k = start + i * 2;
      m.index.push(k, k + 1, k + 3, k, k + 3, k + 2);
    }
  }
  if (caps) {
    for (const [angle, way] of [
      [from, -1],
      [to, 1],
    ]) {
      const a = rad(angle);
      const s = Math.sin(a);
      const c = Math.cos(a);
      const start = m.position.length / 3;
      for (const [r, y] of outline) {
        m.position.push(r * s, y, r * c);
        m.normal.push(c * way, 0, -s * way);
        m.uv.push(angle === from ? 0 : 1, 0);
      }
      for (let i = 1; i < n - 1; i++) m.index.push(start, start + (way > 0 ? i : i + 1), start + (way > 0 ? i + 1 : i));
    }
  }
  return finish(m);
}

/** The body of a rail: bevelled, with a groove for the light. */
export function rail([inner, outer]: [number, number]) {
  const h = RAIL_HEIGHT;
  const bevel = 0.022;
  const groove = 0.02;
  const middle = (inner + outer) / 2;
  const left = [0, 1, 2, 3, 4].map((i): [number, number] => {
    const turn = (Math.PI / 2) * (i / 4);
    return [inner + bevel * (1 - Math.cos(turn)), h - bevel * (1 - Math.sin(turn))];
  });
  const right: [number, number][] = [...left].reverse().map(([r, y]) => [outer - (r - inner), y]);
  return sweep([
    [inner, 0],
    ...left,
    [middle - groove, h],
    [middle - groove, h - 0.006],
    [middle + groove, h - 0.006],
    [middle + groove, h],
    ...right,
    [outer, 0],
  ]);
}

/** A flat band along the arc: u runs along it, v across it. */
export function band(radius: number, width: number, y: number, from = OPENING, to = 360 - OPENING, segments = 260) {
  const m = mesh();
  for (let i = 0; i <= segments; i++) {
    const a = rad(from + ((to - from) * i) / segments);
    for (const [k, v] of [
      [-1, 0],
      [1, 1],
    ]) {
      const r = radius + (width / 2) * k;
      m.position.push(r * Math.sin(a), y, r * Math.cos(a));
      m.normal.push(0, 1, 0);
      m.uv.push(i / segments, v);
    }
    if (i < segments) m.index.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2);
  }
  return finish(m);
}

/** The scale of a dial: `count` lines between two radii, every tenth one longer. */
export function ticks(inner: number, outer: number, y: number, count: number, width: number, from = OPENING, to = 360 - OPENING) {
  const m = mesh();
  for (let i = 0; i <= count; i++) {
    const a = rad(from + ((to - from) * i) / count);
    const s = Math.sin(a);
    const c = Math.cos(a);
    const big = i % 10 === 0;
    const end = big ? outer : inner + (outer - inner) * (i % 5 === 0 ? 0.74 : 0.46);
    const w = (width / 2) * (big ? 1.6 : 1);
    const k = m.position.length / 3;
    for (const [r, t] of [
      [inner, -w],
      [end, -w],
      [end, w],
      [inner, w],
    ]) {
      m.position.push(r * s + t * c, y, r * c - t * s);
      m.normal.push(0, 1, 0);
      m.uv.push(i / count, 0);
    }
    m.index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  return finish(m);
}

/** A disc with a small bevel, seen from above and from the side. */
export function disc(radius: number, depth: number, segments = 160) {
  const m = mesh();
  const c = 0.03;
  const line: [number, number, number, number][] = [
    [0, 0, 0, 1],
    [radius - c, 0, 0, 1],
    [radius - c * 0.3, -c * 0.3, 0.7, 0.7],
    [radius, -c, 1, 0],
    [radius, -depth, 1, 0],
  ];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    for (const [r, y, nr, ny] of line) {
      m.position.push(r * Math.sin(a), y, r * Math.cos(a));
      m.normal.push(nr * Math.sin(a), ny, nr * Math.cos(a));
      m.uv.push(r / radius, 0);
    }
    if (i < segments)
      for (let j = 0; j < line.length - 1; j++) {
        const k = i * line.length + j;
        const n = k + line.length;
        m.index.push(k, k + 1, n + 1, k, n + 1, n);
      }
  }
  return finish(m);
}

/** A rounded rectangle whose corners flow into the sides, like the corners of a phone. */
export function squircle(width: number, height: number, radius: number, steps = 14, power = 2.55) {
  const r = Math.min(radius * 1.22, width / 2, height / 2);
  const points: [number, number][] = [];
  const corners: [number, number, boolean][] = [
    [1, 1, false],
    [-1, 1, true],
    [-1, -1, false],
    [1, -1, true],
  ];
  for (const [sx, sy, swap] of corners)
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * (Math.PI / 2);
      const [c, s] = swap ? [Math.sin(t), Math.cos(t)] : [Math.cos(t), Math.sin(t)];
      points.push([sx * (width / 2 - r + r * Math.abs(c) ** (2 / power)), sy * (height / 2 - r + r * Math.abs(s) ** (2 / power))]);
    }
  return points;
}
function shape(points: [number, number][]) {
  const s = new Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  s.closePath();
  return s;
}

/** A flat plate; its picture fills it. */
export function plate(width: number, height: number, radius: number, steps = 14) {
  const g = new ShapeGeometry(shape(squircle(width, height, radius, steps)));
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / width + 0.5, p.getY(i) / height + 0.5);
  return g;
}

/** A thick rounded plate with soft edges: its face lies at z = 0. */
export function slab(width: number, height: number, depth: number, radius: number, bevel: number) {
  const g = new ExtrudeGeometry(shape(squircle(width - bevel * 2, height - bevel * 2, radius - bevel, 16)), {
    depth: depth - bevel * 2,
    bevelEnabled: true,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 6,
    steps: 1,
  });
  g.translate(0, 0, -depth + bevel);
  return g;
}

/** The outline of a ring of a squircle, for a thin frame. */
export function frame(width: number, height: number, radius: number, thickness: number) {
  const outer = shape(squircle(width, height, radius, 16));
  const hole = new Path();
  squircle(width - thickness * 2, height - thickness * 2, radius - thickness, 16)
    .reverse()
    .forEach(([x, y], i) => (i ? hole.lineTo(x, y) : hole.moveTo(x, y)));
  hole.closePath();
  outer.holes.push(hole);
  return new ShapeGeometry(outer);
}
