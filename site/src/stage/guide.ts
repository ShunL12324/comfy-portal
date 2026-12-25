import type { Texture } from 'three';
import { clamp, lerp, seg, smooth } from './motion';
import type { Moment } from './stage';

/** What the stage of a guide shows: the phone, and on it what the step beside it is about. */
export interface Setting {
  screen: Texture;
  /** 0…1 how far down the page is */
  way: number;
  /** 0…1 how far the stage has come out of the dark */
  opening: number;
  time: number;
  px: number;
  py: number;
  aspect: number;
}

const rad = Math.PI / 180;

export function set(s: Setting): Moment {
  const turn = (lerp(-6, -13, s.way) + s.px * 2.2) * rad;
  const distance = 10.8;
  const high = 3.95 * (s.aspect < 1.6 ? clamp(1.6 / s.aspect, 1, 1.3) : 1);
  const up = smooth(seg(s.opening, 0, 1));
  return {
    camera: { from: [distance * Math.sin(turn), 1.95 - s.py * 0.14, 0.6 + distance * Math.cos(turn)], to: [0, 1.56, 0.6], high, x: 0.232, y: -0.012 },
    works: { turn: 0, light: 0, reach: 1 },
    rails: 1,
    phone: { at: [0, 1.62, 0.63], turn: -9 + s.px * 1.2, tilt: -1.4, light: up },
    screen: { a: s.screen, b: null, mix: 0, light: 1 },
    graph: { grow: 0, leave: 0, land: 0, shown: 0 },
    print: { on: 'phone', seen: 0, form: 0, lit: 0, flare: 0, wide: 0 },
    pad: { at: [0, 0, 0], turn: 0, works: 0, light: 0, first: 0 },
    halo: { gain: 0.035 * up, x: 0, y: 2.4, size: 17 },
    icon: { white: 0, tile: 0 },
    glow: 0,
    light: up,
    time: s.time,
  };
}
