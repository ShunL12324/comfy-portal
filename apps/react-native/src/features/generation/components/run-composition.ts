import type { Rect } from '@/features/gallery/components/media-viewer/transition-geometry';
import { Easing } from 'react-native-reanimated';

export type Plate = 'create' | 'results';
interface Placement {
  scale: number;
  x: number;
  y: number;
}
export interface Path {
  kind: 'hold' | 'expose' | 'pair' | 'travel' | 'reframe';
  compact: Placement;
  same: boolean;
  carrying: boolean;
  duration: number;
  first: boolean;
  reveal: boolean;
}
export const REST: Path = {
  kind: 'hold',
  compact: { x: 0, y: 0, scale: 1 },
  same: true,
  carrying: false,
  duration: 669,
  first: false,
  reveal: true,
};

export function composition(
  create: Rect | undefined,
  result: Rect | undefined,
  same: boolean,
  first: boolean,
  reveal: boolean,
): Path {
  const duration = first ? 734 : 669;
  const fallback: Path = { ...REST, first, reveal, duration, same, kind: 'reframe' };
  if (!create || !result || Math.min(create.width, create.height, result.width, result.height) <= 0) return fallback;
  const x = create.x - result.x + (create.width - result.width) / 2;
  const y = create.y - result.y + (create.height - result.height) / 2;
  const scale = create.width / result.width;
  const compact = { x, y, scale };
  if (scale < 0.66) return { ...fallback, compact, kind: 'travel' };
  if (Math.abs(x) < 3 && Math.abs(y) < 3 && Math.abs(create.width - result.width) < 3) {
    return { ...fallback, kind: same ? 'hold' : 'pair', duration: !same && first ? 875 : duration };
  }
  // A scroll offset or a change of available height can move the same
  // print. Interpolate its two measured boxes rather than fading to paper.
  return same ? { ...fallback, compact, kind: 'travel' } : fallback;
}

function clamp(v: number) {
  'worklet';
  return Math.min(1, Math.max(0, v));
}
function smooth(v: number) {
  'worklet';
  return v * v * (3 - 2 * v);
}
function ease(v: number) {
  'worklet';
  return Easing.bezierFn(0.38, 0.04, 0.15, 1)(clamp(v));
}

export function timeOnPath(p: number, path: Path) {
  'worklet';
  return (path.reveal ? p : 1 - p) * path.duration;
}

export function sectionPose(p: number, path: Path, plate: Plate, index: number) {
  'worklet';
  const result = plate === 'results';
  const time = timeOnPath(p, path);
  const incoming = result === path.reveal;
  const delay = 183 + Math.min(index, 3) * 47 + (path.first ? 65 : 0);
  const raw = incoming ? (time - delay) / 345 : time / 168;
  const positioned =
    raw >= 1
      ? 1
      : raw <= 0
        ? 0
        : incoming
          ? Easing.bezierFn(0.19, 0.82, 0.22, 1)(raw)
          : Easing.bezierFn(0.35, 0.14, 0.45, 0.92)(raw);
  const opacity = incoming ? positioned : 1 - positioned;
  const distance = incoming ? (result && index === 0 ? -16 : 14) * (1 - positioned) : (result ? 38 : -54) * positioned;
  return { opacity, transform: [{ translateY: distance }] };
}

/** Two distinct compositions keep their whole silhouettes. Never assume
 * shared pixels or a subject at a particular location in an arbitrary output. */
export function pairPose(value: number, side: number) {
  'worklet';
  const p = clamp(value);
  const wave = Math.sin(Math.PI * p);
  const end = smooth(clamp(2 * p - 1));
  return {
    opacity: 1 - clamp((p - 0.57) * 3.65),
    x: side * (0.262 * clamp(2 * p) + 0.18 * end),
    y: 0.025 * wave * side,
    scale: p <= 0.5 ? 1 - 0.547 * wave : 0.453 * (1 - end),
  };
}

export function platePose(p: number, path: Path, plate: Plate) {
  'worklet';
  const result = plate === 'results';
  const progress = result ? p : 1 - p;
  if (p <= 0 || p >= 1) return { opacity: progress > 0 ? 1 : 0, transform: [] };
  const time = timeOnPath(p, path);
  const arrived = result === path.reveal;
  if (path.kind === 'expose') return { opacity: 1, transform: [] };
  if (path.kind === 'hold' || (path.kind === 'reframe' && path.same)) {
    // Only one view owns the identical print in a given frame.
    return { opacity: p >= 0.5 === result ? 1 : 0, transform: [] };
  }
  if (path.kind === 'pair') {
    const k = clamp(time / (path.first ? 875 : 590));
    const mixed = 0.34 * k + 0.66 * smooth(k);
    const { x, y, scale, opacity } = pairPose(arrived ? 1 - mixed : mixed, arrived ? 1 : -1);
    return {
      opacity,
      transform: [
        { translateX: `${x * 100}%` as `${number}%` },
        { translateY: `${y * 100}%` as `${number}%` },
        { scale },
      ],
    };
  }
  if (path.kind === 'travel') {
    const k = ease(time / 491);
    const z = path.reveal ? k : 1 - k;
    const { scale, x, y } = path.compact;
    const proportional = scale + (1 - scale) * z;
    // Move the small and large surfaces in the same coordinate system.
    const dx = (result ? 1 - z : -z) * x,
      dy = (result ? 1 - z : -z) * y;
    const swap = ease((time - (path.reveal ? 26 : 148)) / 278);
    const side = path.same ? 0 : arrived ? 1 - swap : -swap;
    const opacity = path.same ? Number(z >= 0.5 === result) : arrived ? 1 : 1 - clamp((swap - 0.6) / 0.4);
    return {
      opacity,
      transform: [
        { translateX: dx },
        { translateY: dy },
        { scale: result ? proportional : proportional / scale },
        { translateX: `${side * 106}%` as `${number}%` },
        { rotate: `${side * 4}deg` as `${number}deg` },
      ],
    };
  }
  const shown = arrived ? ease((time - 128) / 327) : 1 - clamp(time / 168);
  return { opacity: shown, transform: [{ translateY: 14 * (1 - shown) }, { scale: 0.985 + 0.015 * shown }] };
}
