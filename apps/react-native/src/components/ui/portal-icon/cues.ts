import type { SharedValue } from 'react-native-reanimated';
import { platesOf, type Clip, type Plate } from './tracks';

// Only unpack artwork used by this screen. Plain icons never need a clock.
const files = {
  appearance: () => require('../../../../assets/icons/appearance.json'),
  workflow: () => require('../../../../assets/icons/workflow.json'),
  queue: () => require('../../../../assets/icons/queue.json'),
  shutter: () => require('../../../../assets/icons/shutter.json'),
  gallery: () => require('../../../../assets/icons/gallery.json'),
  continue: () => require('../../../../assets/icons/continue.json'),
  compare: () => require('../../../../assets/icons/compare.json'),
} satisfies Record<string, () => Clip>;
export type MotionName = keyof typeof files;
type Drawing = { plates: Plate[]; end: number; rate: number };
const cache = new Map<MotionName, Drawing>();

export function drawingFor(name: MotionName): Drawing {
  const found = cache.get(name);
  if (found) return found;
  const clip: Clip = files[name]();
  const drawing = { plates: platesOf(clip), end: clip.op - 1, rate: clip.fr };
  cache.set(name, drawing);
  return drawing;
}

export interface IconInputs {
  /** Continuous divider fraction, including direction changes during the same drag. */
  split?: number | SharedValue<number>;
  /** One distinct value per accepted task or first visible output. Mounting is silent. */
  eventKey?: number | string | null;
  count?: number;
  active?: boolean;
  pressed?: boolean;
  mode?: 'light' | 'dark' | 'system';
}

export type Cue = {
  /** Keep the last event across a null reset, e.g. while waiting for another response. */
  lastKey: IconInputs['eventKey'];
  target: number;
  /** Snap on restore or reduced motion. A repeat can start from an equivalent drawing. */
  snap: boolean;
  repeatFrom?: number;
};

export function splitFrame(split: number) {
  'worklet';
  return Number.isFinite(split) ? Math.max(0, Math.min(1, split)) * 100 : 50;
}

export function nextCue(name: MotionName, input: IconInputs, reduced: boolean, previous?: Cue): Cue {
  const { eventKey, count, pressed, active, split, mode } = input;
  const lastKey = eventKey ?? previous?.lastKey;
  const received = previous !== undefined && eventKey != null && previous.lastKey !== eventKey;
  const snap = reduced || previous === undefined;
  const contact = !reduced && pressed ? 5 : 0;
  const { end } = drawingFor(name);

  if (name === 'appearance') {
    return { lastKey, target: mode === 'dark' ? end : mode === 'system' ? 18 : 0, snap };
  }
  if (name === 'compare') {
    // The shared divider is read on the UI thread. The button has its own
    // short press track after frame 100, with 101 identical to center.
    // Keep the separate button clock at the neutral frame while scrubbing.
    // Detaching a split must not animate across all the divider positions.
    if (split != null || reduced) return { lastKey, target: 101, snap: true };
    return { lastKey, target: active ? end : pressed ? 106 : 101, snap };
  }
  if (name === 'queue') {
    const occupied = count != null ? count > 0 : !!active || eventKey != null;
    const wasBusy = previous !== undefined && previous.target >= 23;
    if (received) {
      // 23 and 43 show the same stack. A second receipt has its own inbound
      // ticket at the back, so the front ticket never has to disappear.
      return { lastKey, target: wasBusy ? end : 23, snap, repeatFrom: wasBusy ? 23 : undefined };
    }
    if (occupied) return { lastKey, target: wasBusy ? previous.target : 23, snap: true };
    return { lastKey, target: contact, snap: snap || wasBusy };
  }
  if (active || eventKey != null) {
    // Clearing a pending key then putting the same record back is a restore,
    // even if this component stayed mounted while another result loaded.
    const restored = !active && eventKey != null && !received;
    return {
      lastKey,
      target: end,
      snap: snap || restored,
      repeatFrom: received && previous.target === end ? 0 : undefined,
    };
  }
  return { lastKey, target: contact, snap: snap || (previous?.target === end && active == null) };
}
