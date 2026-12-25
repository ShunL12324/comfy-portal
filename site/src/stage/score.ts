import type { Texture } from 'three';
import { clamp, fast, lerp, seg, smooth, smoother, spring, track } from './motion';
import type { Moment, Place } from './stage';
import { POINT } from './stage';

/**
 * The score of the home page. Time is `t`: every act has a place on it. Act n stands still in the window from 2n to 2n + 1,
 * from 2n + 1 to 2n + 2 the page moves on to the next one.
 */
export const ACTS = ['open', 'page', 'shape', 'gallery', 'agent', 'connect', 'end'] as const;

type Key = [t: number, tx: number, ty: number, tz: number, turn: number, height: number, distance: number, high: number, x: number, y: number];
const wide: Key[] = [
  [0, 0, 1.95, 0, 0, 1.85, 11.9, 4.9, 0, -0.27],
  [1, 0, 1.95, 0, 0, 1.95, 11.9, 5.35, 0, -0.03],
  [1.35, 0, 1.92, 0.3, -5, 2.35, 12.1, 5.6, 0.2, 0],
  [1.7, 0, 1.88, 0.45, -8, 2.35, 12, 5.4, 0.21, 0],
  [2.25, 0, 1.8, 0.6, -9, 2.05, 11, 3.95, 0.21, 0],
  [3, 0, 1.8, 0.6, -13, 1.95, 10.6, 3.7, 0.21, 0],
  [3.55, 0, 1.95, 0.2, -48, 2.8, 8.8, 5.1, -0.1, 0],
  [4, 0, 1.96, 0.1, -46, 2.7, 8.8, 4.5, -0.19, 0],
  [5, 0, 1.96, 0.1, -9, 2.3, 9.9, 4.2, -0.19, 0],
  [5.5, 0, 2.3, 0.3, 0, 2.3, 12.4, 6.6, 0, 0],
  [5.98, 0, 2.6, 0.3, 0, 2.5, 12.4, 6.75, 0, -0.14],
  [7, 0, 2.6, 0.3, 0, 2.55, 12.4, 6.45, 0, -0.14],
  [7.5, 0, 1.9, 0.6, 8, 2.6, 12, 5.6, -0.12, 0],
  [8, 0, 1.75, 0.6, 14, 2.5, 11, 4.3, -0.2, 0],
  [9, 0, 1.75, 0.6, 8, 2.25, 10.6, 4.0, -0.2, 0],
  [9.6, 0, 1.6, 0.4, -4, 3.2, 11.5, 5.2, 0, 0],
  [10, 0, 1.6, 0.4, -10, 3.1, 11.5, 4.8, 0.225, -0.035],
  [11, 0, 1.6, 0.4, -16, 2.8, 11.2, 4.5, 0.225, -0.035],
];
const tall: Key[] = [
  [0, 0, 1.95, 0, 0, 2.2, 15.9, 6.3, 0, -0.27],
  [1, 0, 1.95, 0, 0, 2.3, 15.9, 7.4, 0, 0],
  [1.3, 0, 3.1, 0.3, -4, 3.4, 15, 8.9, 0, -0.03],
  [1.76, 0, 3.1, 0.4, -5, 3.3, 14.8, 8.8, 0, -0.03],
  [2.14, 0, 1.8, 0.6, -6, 2.05, 13, 5.7, 0, -0.17],
  [3, 0, 1.8, 0.6, -10, 1.95, 13, 5.5, 0, -0.17],
  [3.55, 0, 1.95, 0.2, -46, 2.8, 11, 7.2, 0, -0.1],
  [4, 0, 1.96, 0.1, -44, 2.7, 11, 6.7, 0, -0.17],
  [5, 0, 1.96, 0.1, -8, 2.3, 12, 6.5, 0, -0.17],
  [5.52, 0, 2.45, 0.3, 0, 2.4, 15, 12.6, 0, -0.06],
  [5.98, 0, 2.6, 0.3, 0, 2.5, 15, 12.8, 0, -0.13],
  [7, 0, 2.6, 0.3, 0, 2.55, 15, 12.4, 0, -0.13],
  [7.5, 0, 1.9, 0.6, 6, 2.6, 14, 8, 0, -0.14],
  [8, 0, 1.8, 0.6, 10, 2.4, 13, 5.7, 0, -0.17],
  [9, 0, 1.8, 0.6, 5, 2.2, 13, 5.5, 0, -0.17],
  [9.6, 0, 1.6, 0.4, -4, 3.2, 14, 7.6, 0, -0.17],
  [10, 0, 1.6, 0.4, -8, 3.2, 14, 7.3, 0, -0.205],
  [11, 0, 1.6, 0.4, -12, 3.0, 14, 7.1, 0, -0.205],
];
const lines = (keys: Key[]) => Array.from({ length: 9 }, (_, i) => track(keys.map((k) => [k[0], k[i + 1]] as [number, number])));
const paths = { wide: lines(wide), tall: lines(tall) };

/**
 * Both scores are drawn for one window: a phone of 390 × 844 points, a computer's of 1440 × 900. Browsers leave less of it, and
 * words take more lines or fewer: things that stand below words follow their last line, and shrink a little before they run out of
 * the window at the bottom. `tops` is where they begin there, `gaps` the air above them, `least` how small they may become, and
 * `spoken` how far the window belongs to the words: not while the nodes of the workflow fill it, nor while words stand beside things.
 */
const DRAWN = {
  tall: { width: 390, height: 844, tops: [450, 337, 347, 381, 334, 389], gaps: [54, 50, 60, 84, 50, 32], least: [0.8, 0.8, 0.7, 0.9, 0.8, 0.8], spoken: track([[0, 1], [1, 0], [1.76, 0], [2.14, 1]]) },
  wide: { width: 1440, height: 900, tops: [430, 430, 264, 264, 264, 264], gaps: [44, 44, 30, 30, 30, 30], least: [0.86, 0.86, 0.7, 0.7, 0.7, 0.7], spoken: track([[0, 1], [1, 0], [5.3, 0], [5.8, 1], [7, 1], [7.45, 0]]) },
};
const inActs = (v: number[]) => track(v.flatMap((x, i) => [[2 * i, x], [2 * i + 1, x]] as [number, number][]));

/** The height of the bar at the top. */
const BAR = 56;
const LIFT = [2.62, 1.62, 0.62, 0];
/** The picture on the run page: its middle on the screen in points, and its height. */
const PREVIEW = { x: 196, y: 288, height: 345 };

export interface Screens {
  gallery: Texture | null;
  run: Texture | null;
  agent: Texture | null;
  servers: Texture | null;
}

export interface Look {
  upright: boolean;
  /** Seconds since the start. */
  time: number;
  /** The pointer, -1…1, already calm. */
  px: number;
  py: number;
  /** 0…1: how far the first picture has come up after the page has opened. */
  opening: number;
  /** Seconds the agent's recording has played. */
  agent: number;
  /** The window, and in it the last line of the words of every act (none: as drawn); `last` is where the words of the last act begin. In points. */
  width: number;
  height: number;
  words: number[];
  last: number;
}

const rad = Math.PI / 180;

type View = Pick<Look, 'upright' | 'width' | 'height' | 'words' | 'last'>;

export function camera(t: number, look: View, px = 0, py = 0): Moment['camera'] {
  const [tx, ty, tz, turn, eye, distance, high, x, y] = (look.upright ? paths.tall : paths.wide).map((f) => f(t));
  if (t > 11.5) return end(t, look);
  const a = (turn + px * 2.6) * rad;
  const place = { from: [tx + distance * Math.sin(a), eye - py * 0.16, tz + distance * Math.cos(a)] as Place, to: [tx, ty, tz] as Place, x };
  const { width, height, words, upright } = look;
  const aspect = width / height;
  // A window that is narrower than the one this was drawn for sees more above and below. In a low one the bar at the top takes a
  // larger share: things stand in the middle of what is below it.
  const d = upright ? DRAWN.tall : DRAWN.wide;
  const bar = upright ? 0 : clamp(BAR / height - BAR / d.height, 0, 0.1);
  const drawn = { ...place, high: (high * (upright ? clamp(0.46 / aspect, 0.72, 1.12) : clamp(1.6 / aspect, 1, 1.5))) / (1 - bar), y: y - bar / 2 };
  const k = words.length ? d.spoken(t) : 0;
  if (!k) return drawn;
  // Sizes: points of this window for one of the window it was drawn for. The things turn about a middle, `up` is what is above it.
  const full = upright ? width / d.width : (height / d.height) * (high / drawn.high);
  const up = (0.5 - y) * d.height - inActs(d.tops)(t);
  const tops = words.map((end, i) => {
    const below = end + d.gaps[i] * clamp((height - end) / 580, 0.5, full);
    return upright ? below : Math.max(below, (0.5 - drawn.y) * height - up * full);
  });
  const size = inActs(tops.map((top, i) => clamp((height - top) / (d.height - d.tops[i]), d.least[i] * full, full)))(t);
  const middle = inActs(tops)(t) + up * size;
  return { ...place, high: lerp(drawn.high, (high * height) / d.height / size, k), y: lerp(drawn.y, 0.5 - middle / height, k) };
}

/** The size of the tile that the stage becomes. */
const TILE = 10.16;

/** The end: up and over the stage until it is seen from straight above, like the icon. */
function end(t: number, { upright, width, height, last }: View): Moment['camera'] {
  const u = smoother(seg(t, 11.55, 12.6));
  const e = lerp(17, 89.95, u) * rad;
  const a = lerp(-26, -90, smooth(u)) * rad;
  const d = lerp(13, 34, u ** 1.5);
  const y = lerp(0.35, 0, u);
  const aspect = width / height;
  const bar = 64 / height;
  const free = last / height - bar;
  const high = upright ? lerp(9, TILE / Math.min(0.8 * aspect, 0.84 * free), u) : lerp(6.4, 15.4 * clamp(1.6 / aspect, 1, 1.4), u);
  return { from: [Math.cos(e) * Math.sin(a) * d, y + Math.sin(e) * d, Math.cos(e) * Math.cos(a) * d], to: [0, y, 0], high, x: upright ? 0 : -0.205 * u, y: upright ? (0.5 - bar - free / 2) * u : 0 };
}

export function compose(t: number, look: Look, screens: Screens, cell: ((pad: Moment['pad']) => { at: Place; scale: number }) | null): Moment {
  const { upright, time, opening } = look;
  const cam = camera(t, look, look.px, look.py);

  // The works stand up when the page opens, and lie down again when the page moves on.
  const rise = (i: number) => spring(seg(opening, 0.05 + i * 0.09, 0.62 + i * 0.09), 0.86, 0.9);
  const sink = smoother(seg(t, 1.02, 1.62));
  const ringTurn = (i: number) => (i % 2 ? 1 : -1) * (26 * (1 - fast(seg(opening, i * 0.05, 0.95), 3)) + Math.sin(time * 0.16 + i * 1.3) * 2.4 + smooth(seg(t, 0, 1.4)) * 7);
  const back = smooth(seg(t, 1.1, 1.75));
  const rails: Moment['rails'] = LIFT.map((lift, i) => ({
    start: 0,
    end: 1.02 * fast(seg(opening, 0.04 * i, 0.55 + 0.04 * i), 2),
    gain: 0.6 + 0.9 * Math.exp(-opening / 0.22),
    turn: i === 3 ? 0 : ringTurn(i) * (1 - back),
    lift: lift * rise(2 - i) * (1 - sink),
  }));
  if (t > 1) for (const r of rails) r.gain *= 1 - smooth(seg(t, 1.05, 1.5));

  // The workflow: light runs through the cables, they let go, the nodes find their place on the page.
  // In an upright window they have to be there before the words, which stand where they come from.
  const graph = upright
    ? { show: smooth(seg(t, 1.12, 1.32)), run: seg(t, 1.2, 1.5), cut: seg(t, 1.46, 1.6), fly: seg(t, 1.52, 2.14) }
    : { show: smooth(seg(t, 1.12, 1.36)), run: seg(t, 1.2, 1.6), cut: seg(t, 1.56, 1.72), fly: seg(t, 1.62, 2.42) };
  if (t > 2.2 && t < 3.4) rails.forEach((r, i) => ((r.gain = 0.55 * smooth(seg(t, 2.3 + i * 0.05, 2.6 + i * 0.05)) * (1 - smooth(seg(t, 3.0, 3.3)))), (r.end = 1.02 * smooth(seg(t, 2.25 + i * 0.05, 2.75 + i * 0.05)))));

  // The picture leaves the phone as a wall of noise and becomes a portrait, from the top down.
  const out = smoother(seg(t, 3.08, 3.72));
  const done = smooth(seg(t, 4.02, 4.94)) * 0.62 + seg(t, 3.98, 4.96) * 0.38;
  if (t >= 3.4 && t < 7.2)
    rails.forEach((r, i) => {
      r.end = clamp(lerp(0.1, 1.02, smooth(seg(t, 3.6 + i * 0.04, 4.9 + i * 0.02))));
      r.gain = (0.62 + 1.3 * Math.exp(-Math.abs(t - 4.97) / 0.05)) * smooth(seg(t, 3.4, 3.7)) * (1 - 0.62 * smooth(seg(t, 5.2, 5.6)));
    });

  const phoneTurn = track([[0, 0], [1, 0], [1.6, -6], [2.3, -9], [3, -12], [3.4, -20], [7.4, 14], [8, 8], [9, 4], [9.8, -4], [11, -9]])(t);
  const away = smooth(seg(t, 3.12, 3.5)) * (1 - smooth(seg(t, 7.35, 7.85)));
  const phone: Moment['phone'] = {
    at: [0, 1.8 - (t < 5 ? 0.5 * away : 0.22 * away) + Math.sin(time * 0.7) * 0.012, 0.63 - (t < 5 ? 1.4 * away : 0.8 * away)],
    turn: phoneTurn + look.px * 1.6,
    tilt: -1.6,
    light: (1 - away) * lerp(0.0, 1, smooth(seg(opening, 0, 0.35))),
  };
  if (t > 11.2) phone.light *= 1 - smooth(seg(t, 11.2, 11.5));

  // The place of the preview on the phone, in the world.
  const a = phone.turn * rad;
  const px = (PREVIEW.x - 201) * POINT;
  const py = (437 - PREVIEW.y) * POINT;
  const from: Place = [phone.at[0] + px * Math.cos(a), 1.8 + py, 0.63 - px * Math.sin(a) + 0.03];
  const wall: Moment['wall'] = {
    at: [lerp(from[0], 0, out), lerp(from[1], 1.96, out), lerp(from[2], 0.1, out)],
    turn: lerp(-12, track([[3.7, -6], [5, -8]])(t), out),
    scale: lerp((PREVIEW.height * POINT) / 3.35, 1, out),
    done: t < 3.08 ? 0 : done,
    light: smooth(seg(t, 3.06, 3.16)),
    touch: t > 3.9 && t < 5.15 ? 1 : 0,
  };

  // The works float about, then each finds its day.
  const pad: Moment['pad'] = {
    show: smooth(seg(t, 5.05, 5.5)) * (1 - smooth(seg(t, 7.1, 7.45))),
    fly: seg(t, 5.58, 6.92),
    light: smooth(seg(t, 5.55, 5.95)) * (1 - smooth(seg(t, 7.1, 7.5))),
    at: [0, 2.62 + 0.7 * smooth(seg(t, 7.05, 7.6)), 0.3],
    turn: track([[5.4, -9], [6.4, -3], [7, 2]])(t) + look.px * 2.2,
    tilt: track([[5.4, -7], [6.6, -2.4]])(t),
    spread: upright ? [0.42, 1.25] : [1, 1],
  };
  if (t > 5 && cell) {
    // It steps forward, out of the way of the iPad, before it flies.
    const step = smooth(seg(t, 5.05, 5.5));
    wall.at = [lerp(0, -0.35, step), lerp(1.96, 2.35, step), lerp(0.1, 1.9, step)];
    const grown = lerp(1, 0.62, step);
    const home = cell(pad);
    const k = smoother(seg(pad.fly, 0, 0.42));
    const b = 2 * k * (1 - k);
    const c = k * k;
    const d = (1 - k) ** 2;
    wall.at = [wall.at[0] * d + ((wall.at[0] + home.at[0]) / 2) * b + home.at[0] * c, wall.at[1] * d + ((wall.at[1] + home.at[1]) / 2 + 0.5) * b + home.at[1] * c, wall.at[2] * d + 1.6 * b + (home.at[2] + 0.012) * c];
    wall.scale = lerp(grown, home.scale, smooth(seg(pad.fly, 0, 0.42)));
    wall.turn = lerp(lerp(-8, 5, step), pad.turn, smooth(seg(pad.fly, 0, 0.4)));
    wall.light = 1 - (pad.fly >= 0.425 ? 1 : 0);
  }

  // A run has failed: the outer line is broken. The agent closes it.
  const fixed = seg(look.agent, 2.0, 2.9);
  if (t > 7.2 && t < 9.7) {
    const on = smooth(seg(t, 7.5, 7.95));
    const flicker = [1, 0.25, 0.9, 0.15, 0.7, 0.3][Math.floor(time * 15) % 6];
    const beat = Math.exp(-Math.max(0, look.agent - 2.9) / 0.4);
    rails.forEach((r, i) => {
      r.end = i === 0 ? lerp(0.62, 1.02, smoother(fixed)) : 1.02 * smooth(seg(look.agent, 2.9 + i * 0.12, 3.9 + i * 0.12));
      r.gain = on * (i === 0 ? (fixed <= 0 ? 0.3 * (Math.sin(time * 1.7) > 0.86 ? flicker : 1) : 0.62 + (fixed >= 1 ? beat : 0)) : 0.62 + beat * 0.8);
      if (i === 0 && fixed <= 0) r.gain *= 0.8;
    });
  }

  // Three steps, three lines.
  if (t >= 9.2 && t < 11.5)
    rails.forEach((r, i) => {
      const off = 1 - smooth(seg(t, 9.3, 9.6));
      const order = i === 0 ? seg(t, 9.95, 10.18) : i === 1 ? seg(t, 10.2, 10.43) : i === 2 ? seg(t, 10.45, 10.68) : seg(t, 10.7, 10.93);
      if (t > 9.6) r.end = 1.02 * smooth(order);
      r.gain = t > 9.6 ? 0.62 : r.gain * off;
    });

  // The stage closes and is the icon.
  const icon = { white: 0, tile: 0 };
  if (t >= 11.5) {
    rails.forEach((r, i) => {
      r.lift = -0.1 * smooth(seg(t, 12.2, 12.6));
      r.turn = 0;
      r.end = 1.02;
      r.start = 1.03 * smooth(seg(t, 11.85 + 0.05 * (3 - i), 12.4 + 0.05 * (3 - i)));
      r.gain = 0.62 * (1 - smooth(seg(t, 12.35, 12.55)));
    });
    icon.white = t > 12.2 ? 4.7 * smoother(seg(t, 12.2, 12.72)) : 0;
    icon.tile = smooth(seg(t, 11.6, 12.1));
  }

  const screen: Moment['screen'] =
    t < 1.5
      ? { a: screens.gallery, b: screens.run, mix: smoother(seg(t, 1.1, 1.36)) }
      : t < 5
        ? { a: screens.run, b: null, mix: 0 }
        : { a: screens.agent, b: screens.servers, mix: smoother(seg(t, 9.25, 9.6)) };

  const warm = track([[0, 0.02], [1.2, 0.05], [2.2, 0.13], [3.6, 0.1], [5, 0.15], [5.8, 0.03], [7.2, 0.04], [8, 0.13], [9.5, 0.08], [11, 0.09]])(t);
  return {
    camera: cam,
    rails,
    works: {
      stand: (ring, order) => {
        const o = ring % 2 ? order : 1 - order;
        const start = 0.18 + ring * 0.06 + 0.26 * o;
        return spring(seg(opening, start, start + 0.42), 0.6, 1.1) * (1 - smooth(seg(t, 0.98 + 0.22 * o + 0.05 * ring, 1.16 + 0.22 * o + 0.05 * ring)));
      },
      light: (ring, order) => {
        const o = ring % 2 ? order : 1 - order;
        return 0.98 * smooth(seg(opening, 0.16 + 0.26 * o + ring * 0.06, 0.34 + 0.26 * o + ring * 0.06)) * (1 - smooth(seg(t, 0.98 + 0.2 * o, 1.14 + 0.2 * o)));
      },
    },
    phone,
    screen,
    halo: { gain: warm * lerp(1, 1, opening), x: -5, y: 3.4, size: 26, color: t > 7.2 && t < 9.6 ? '#8a6a3a' : '#8a5a42' },
    graph,
    wall,
    pad,
    icon,
    glow: 0.3 * (1 - smooth(seg(t, 12.2, 12.6))),
    light: t > 11.5 ? smooth(seg(t, 11.55, 11.9)) : 1,
    time,
  };
}
