import type { Texture } from 'three';
import { clamp, lerp, seg, smooth } from './motion';
import type { Moment } from './stage';

/** What the stage of a guide shows. Every step that is reached lights a rail; when nothing connects, the outer one is broken. */
export interface Setting {
  screen: Texture;
  /** 0…1 for each rail, from the outside in. */
  rails: number[];
  broken: number;
  /** Seconds since everything was lit. */
  beat: number;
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
  const turn = (lerp(-7, -15, s.way) + s.px * 2.6) * rad;
  const distance = 10.8;
  const high = 3.95 * (s.aspect < 1.6 ? clamp(1.6 / s.aspect, 1, 1.3) : 1);
  const flicker = [1, 0.25, 0.9, 0.15, 0.7, 0.3][Math.floor(s.time * 15) % 6];
  const beat = Math.exp(-s.beat / 0.7);
  return {
    camera: { from: [distance * Math.sin(turn), 2.15 - s.py * 0.16, 0.6 + distance * Math.cos(turn)], to: [0, 1.74, 0.6], high, x: 0.222, y: -0.012 },
    rails: s.rails.map((on, i) => ({
      start: 0,
      end: 1.02 * (i === 0 ? lerp(on, Math.min(on, 0.62), s.broken) : on),
      gain: (0.6 + beat * 0.9) * (i === 0 ? lerp(1, 0.45 * (Math.sin(s.time * 1.7) > 0.86 ? flicker : 1), s.broken) : lerp(1, 0.16, s.broken)) * (on > 0.002 ? 1 : 0),
      turn: 0,
      lift: 0,
    })),
    works: { stand: () => 0, light: () => 0 },
    phone: { at: [0, 1.8 + Math.sin(s.time * 0.7) * 0.012, 0.63], turn: -9 + s.px * 1.6, tilt: -1.6, light: smooth(seg(s.opening, 0, 0.7)) },
    screen: { a: s.screen, b: null, mix: 0 },
    halo: { gain: (0.05 + 0.03 * s.rails.reduce((a, b) => a + b, 0)) * s.opening, x: -5, y: 3.4, size: 26, color: s.broken > 0.5 ? '#8a6a3a' : '#8a5a42' },
    graph: { show: 0, run: 0, cut: 0, fly: 0 },
    wall: { at: [0, 0, 0], turn: 0, scale: 1, done: 0, light: 0, touch: 0 },
    pad: { show: 0, fly: 0, light: 0, at: [0, 0, 0], turn: 0, tilt: 0, spread: [1, 1] },
    icon: { white: 0, tile: 0 },
    glow: 0.3,
    light: smooth(seg(s.opening, 0, 0.6)),
    time: s.time,
  };
}
