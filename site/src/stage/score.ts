import type { Texture } from 'three';
import { clamp, fast, lerp, seg, smooth, smoother, track } from './motion';
import { FIRST } from './pad';
import { PRINT } from './print';
import { BAR, POINT, PREVIEW, type Moment, type Place } from './stage';

/**
 * The score of the home page. Time is `t`, and it only moves with the page. Every act has its part of it:
 *
 *   open    .5 – 1   the phone, and a row of works behind it that is going dark
 *   page     1 – 3   a workflow in the dark; three of its nodes settle on one page
 *   shape    3 – 5   the camera goes into the picture on the phone: noise, then a portrait that fills the window
 *   gallery  5 – 7   the camera goes back: the portrait hangs among the other works, on an iPad
 *   end      8 – 9   the stage from above is the icon of the app
 *
 * One thing moves at a time.
 */
export const ACTS = { open: [0.5, 1], page: [1, 3], shape: [3, 5], gallery: [5, 7], end: [8, 9] } as const;
export type Act = keyof typeof ACTS;
/** When the words of an act are there. */
export const SAID: Record<Act, [number, number]> = { open: [-1, 0.66], page: [2.46, 3], shape: [4.55, 5], gallery: [5.86, 6.9], end: [8.74, 99] };

export interface Screens {
  gallery: Texture | null;
  bare: Texture | null;
  run: Texture | null;
  /** The page of the app once it runs: the picture stands above the cards. */
  open: Texture | null;
  /** 0…1 how far the phone has gone over to it, and whether it goes through the dark (the recording gets there by itself). */
  turned: number;
  dip: boolean;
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
  /** The window, and in it the last line of the words of every act (0: as drawn); `last` is where the words of the end begin. In points. */
  width: number;
  height: number;
  words: { open: number; page: number; gallery: number };
  last: number;
}
type View = Pick<Look, 'upright' | 'width' | 'height' | 'words' | 'last'>;

/** The camera: what it looks at, from which side (degrees), how high its eye is, how far away, how much it sees, and where the middle stands in the window. */
interface Shot {
  to: Place;
  turn: number;
  eye: number;
  distance: number;
  high: number;
  x: number;
  y: number;
}
/**
 * The shots are drawn for a window of 1440 × 900, and for a phone of 390 × 844. Things that stand below words follow their last line:
 * `top` is where they begin there, `gap` the air above them, `least` how small they may become before the window cuts them.
 * `room` is the share of the window that stays free above them, whatever the words take.
 */
interface Drawn extends Shot {
  top?: number;
  gap?: number;
  least?: number;
  room?: number;
}
const DRAWN: Record<'wide' | 'tall', { width: number; height: number; open: Drawn; page: Drawn; gallery: Drawn }> = {
  wide: {
    width: 1440,
    height: 900,
    open: { to: [0, 1.77, 0], turn: 0, eye: 1.72, distance: 11.9, high: 5.1, x: 0, y: -0.27, top: 451, gap: 56, least: 0.86 },
    page: { to: [0, 1.6, 0.6], turn: -8, eye: 1.95, distance: 11, high: 4.05, x: 0.232, y: 0 },
    gallery: { to: [0, 2.6, 0.3], turn: 0, eye: 2.6, distance: 12.4, high: 6.85, x: 0, y: -0.125, top: 286, gap: 40, least: 0.7 },
  },
  tall: {
    width: 390,
    height: 844,
    open: { to: [0, 1.77, 0], turn: 0, eye: 1.9, distance: 15.9, high: 6.5, x: 0, y: -0.27, top: 472, gap: 52, least: 0.8 },
    page: { to: [0, 1.6, 0.6], turn: -6, eye: 1.9, distance: 13, high: 5.7, x: 0, y: -0.175, top: 339, gap: 44, least: 0.8, room: 0.37 },
    gallery: { to: [0, 2.6, 0.3], turn: 0, eye: 2.6, distance: 15, high: 8.3, x: 0.31, y: -0.16, top: 336, gap: 48, least: 0.86 },
  },
};
const rad = Math.PI / 180;

function fit(name: 'open' | 'page' | 'gallery', { upright, width, height, words }: View): Shot {
  const d = upright ? DRAWN.tall : DRAWN.wide;
  const shot = d[name];
  const aspect = width / height;
  const bar = upright ? 0 : clamp(BAR / height - BAR / d.height, 0, 0.1);
  // A window that is narrower than the one this was drawn for sees more above and below. In a low one the bar takes a larger share.
  const high = (shot.high * (upright ? clamp(0.46 / aspect, 0.72, 1.12) : clamp(1.6 / aspect, 1, 1.5))) / (1 - bar);
  const y = shot.y - bar / 2;
  if (!shot.top || !words[name]) return { ...shot, high, y };
  const full = upright ? width / d.width : (height / d.height) * (shot.high / high);
  const up = (0.5 - shot.y) * d.height - shot.top;
  const below = Math.max(words[name] + shot.gap! * clamp((height - words[name]) / 580, 0.5, full), (shot.room ?? 0) * height);
  const top = upright ? below : Math.max(below, (0.5 - y) * height - up * full);
  const size = clamp((height - top) / (d.height - shot.top), shot.least! * full, full);
  return { ...shot, high: (shot.high * height) / d.height / size, y: 0.5 - (top + up * size) / height };
}

/** The phone's turn while the camera looks straight at its picture. */
const FRONT = -5;
const PHONE: Place = [0, 1.62, 0.63];
const PAD: Place = [0, 2.6, 0.3];

/** The portrait fills the window: she on the left, the words in the dark on the right; in an upright window the words stand on her pullover. */
function poster(on: 'phone' | 'pad', { upright, width, height }: View, near: number): Shot {
  const aspect = width / height;
  const see = (upright ? clamp(PRINT.ratio / (1.42 * aspect), 0.96, 1.24) : clamp(PRINT.ratio / (0.6 * aspect), 0.76, 0.98)) * near;
  const x = upright ? -0.022 : 0.185 * aspect * see;
  const y = 0.5 + (upright ? 0.015 : 0.045) * see - 0.5 * see;
  const a = on === 'phone' ? FRONT * rad : 0;
  const size = on === 'phone' ? PREVIEW.height * POINT : FIRST.height;
  const at = on === 'phone' ? [(PREVIEW.x - 201) * POINT, (437 - PREVIEW.y) * POINT, 0.0148] : [FIRST.x, FIRST.y, 0.0095];
  const base = on === 'phone' ? PHONE : PAD;
  const u = at[0] + x * size;
  const to: Place = [base[0] + u * Math.cos(a) + at[2] * Math.sin(a), base[1] + at[1] + y * size, base[2] - u * Math.sin(a) + at[2] * Math.cos(a)];
  return { to, turn: a / rad, eye: to[1], distance: 2.9 * see * size, high: see * size, x: 0, y: 0 };
}

/** From one shot to another as a camera moves: what stays in its place in the window does not wander, however large the step is. */
function between(a: Shot, b: Shot, e: number): Shot {
  if (e <= 0) return a;
  if (e >= 1) return b;
  const high = Math.exp(lerp(Math.log(a.high), Math.log(b.high), e));
  const w = Math.abs(a.high - b.high) < 0.02 * a.high ? e : (high - a.high) / (b.high - a.high);
  const aim = (i: number) => lerp(a.to[i], b.to[i], w);
  return {
    to: [aim(0), aim(1), aim(2)],
    turn: lerp(a.turn, b.turn, e),
    eye: aim(1) + lerp((a.eye - a.to[1]) / a.distance, (b.eye - b.to[1]) / b.distance, e) * Math.exp(lerp(Math.log(a.distance), Math.log(b.distance), e)),
    distance: Math.exp(lerp(Math.log(a.distance), Math.log(b.distance), e)),
    high,
    x: lerp(a.x * a.high, b.x * b.high, w) / high,
    y: lerp(a.y * a.high, b.y * b.high, w) / high,
  };
}

export function camera(t: number, look: View, px = 0, py = 0): Moment['camera'] {
  if (t >= ACTS.end[0]) return end(t, look);
  // While the portrait stands in the window, the camera comes a little nearer.
  const near = 1 - 0.035 * smooth(seg(t, 3.5, 5));
  let s: Shot;
  if (t < 3) s = between(fit('open', look), fit('page', look), smoother(seg(t, 0.62, 1.32)));
  else if (t < 5) s = between(fit('page', look), poster('phone', look, near), smoother(seg(t, 3.1, 3.66)));
  else s = between(poster('pad', look, near), fit('gallery', look), smoother(seg(t, 5.04, 5.8)));
  // The pointer moves the eye a little, and less the closer it is.
  const calm = clamp((s.distance - 2) / 8, 0.12, 1);
  const a = (s.turn + px * 2.2 * calm) * rad;
  return { from: [s.to[0] + s.distance * Math.sin(a), s.eye - py * 0.14 * calm, s.to[2] + s.distance * Math.cos(a)], to: s.to, high: s.high, x: s.x, y: s.y };
}

/** The size of the tile that the stage becomes. */
const TILE = 10.16;

/** The end: up and over the stage until it is seen from straight above, small, like the icon. */
function end(t: number, { upright, width, height, last }: View): Moment['camera'] {
  const u = smoother(seg(t, 8.06, 8.8));
  const e = lerp(16, 89.95, u) * rad;
  const a = lerp(-24, -90, smooth(u)) * rad;
  // The icon stands above the words, with as much air as it is high.
  const size = clamp(0.155 * height, 60, 148);
  const middle = (last || height * 0.46) - size * (upright ? 0.86 : 0.92);
  const high = Math.exp(lerp(Math.log(upright ? 10.5 : 6.6), Math.log((TILE * height) / size), u));
  const d = 2.1 * high;
  const y = lerp(0.35, 0, u);
  const w = seg(high, upright ? 10.5 : 6.6, (TILE * height) / size);
  void width;
  return { from: [Math.cos(e) * Math.sin(a) * d, y + Math.sin(e) * d, Math.cos(e) * Math.cos(a) * d], to: [0, y, 0], high, x: 0, y: (0.5 - middle / height) * w };
}

export function compose(t: number, look: Look, screens: Screens): Moment {
  const { time, opening } = look;
  const phoneTurn = track([[0, 0], [0.62, 0], [1.32, -9], [3, -11], [3.66, FRONT]])(t);
  // The light comes up on the phone first, then on the works behind it.
  const up = smooth(seg(opening, 0, 0.55));
  const row = smooth(seg(opening, 0.34, 1)) * (1 - smooth(seg(t, 0.68, 1.06)));
  const landed = t >= 2.44;
  // The phone goes over to the running page by itself, so that it is whole wherever the page stops.
  const { turned, dip } = screens;
  return {
    camera: camera(t, look, look.px, look.py),
    works: { turn: -8 - time * 0.42 - 9 * (1 - fast(opening, 3)), light: 0.62 * row, reach: look.upright ? 30 : 38 },
    phone: { at: PHONE, turn: phoneTurn + look.px * 1.2 * (1 - smooth(seg(t, 3, 3.4))), tilt: -1.4 * (1 - smooth(seg(t, 3, 3.66))), light: up * (1 - smooth(seg(t, 3.2, 3.42))) },
    rails: t < 5 ? 0.8 * up * (1 - smooth(seg(t, 3.1, 3.3))) : t < 8 ? 0 : lerp(0.32, 0.16, seg(t, 8.1, 8.5)),
    screen: t < 1.6 ? { a: screens.gallery, b: screens.bare, mix: smoother(seg(t, 1.26, 1.5)), light: 1 } : { a: turned >= 0.5 ? screens.open : landed ? screens.run : screens.bare, b: null, mix: 0, light: dip ? smooth(Math.abs(2 * turned - 1)) : 1 },
    graph: { grow: seg(t, 1.5, 1.94), leave: seg(t, 2, 2.2), land: seg(t, 2.05, 2.43), shown: landed || t < 1.4 ? 0 : 1 },
    print: {
      on: t < 5 ? 'phone' : 'pad',
      seen: t < 5 ? smooth(seg(turned, 0.5, 1)) : 1 - smooth(seg(t, 6.93, 7)),
      wide: t < 5 ? smooth(seg(t, 3.16, 3.5)) : 1 - smooth(seg(t, 5.02, 5.3)),
      form: seg(t, 3.74, 4.26),
      lit: seg(t, 4.2, 4.5),
      flare: 1.7 * smooth(seg(t, 4.2, 4.34)) * (1 - 0.86 * smooth(seg(t, 4.44, 4.7))) * (1 - smooth(seg(t, 5, 5.2))),
    },
    pad: { at: PAD, turn: look.px * 1.4 * smooth(seg(t, 5.6, 6)), works: seg(t, 5.16, 5.74) * (1 - smooth(seg(t, 6.93, 7))), light: smooth(seg(t, 5.56, 5.84)) * (1 - smooth(seg(t, 6.93, 7))), first: 0 },
    halo: { gain: 0.05 * up * (1 - 0.6 * seg(t, 0.7, 1.3)) * (t < 3.6 ? 1 : 0), x: 0, y: 2.4, size: 17 },
    // The stage closes and is the icon.
    icon: { white: t > 8.4 ? 4.7 * smoother(seg(t, 8.5, 8.86)) : 0, tile: t < 8 ? 0 : smooth(seg(t, 8.1, 8.45)) },
    glow: 0.9 * smooth(seg(t, 4.2, 4.3)) * (1 - smooth(seg(t, 5, 5.2))),
    light: t < 7 ? 1 : t < 8 ? 0 : smooth(seg(t, 8.0, 8.3)),
    time,
  };
}
