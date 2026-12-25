import { useMotionReduced } from '@/components/ui/design-system/interaction-motion';
import { designTokens as t } from '@/constants/design-tokens';
import { measureInWindow, type Rect } from '@/features/gallery/components/media-viewer/transition-geometry';
import { Image } from 'expo-image';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { composition, platePose, REST, sectionPose, timeOnPath, type Path, type Plate } from './run-composition';

import { relatedPrints } from './print-structure';

type Surface = { box: RefObject<View | null>; key?: string; ready: boolean; uri?: string };
type Marker = 'chip' | 'proof';
interface Stamp {
  from: Rect;
  to: Rect;
  uri: string;
  base: Rect;
}
interface Cue {
  serial: number;
  show: boolean;
  first: boolean;
  measuring: boolean;
}
interface Slots {
  create?: Surface;
  results?: Surface;
  chip?: RefObject<View | null>;
  proof?: RefObject<View | null>;
}
interface Stage {
  path: SharedValue<Path>;
  phase: SharedValue<number>;
  bind: (part: Plate, surface: Surface) => () => void;
  show: (part: Plate, key?: string) => void;
  tag: (mark: Marker, box: RefObject<View | null>) => () => void;
}
export const RunStage = createContext<Stage | null>(null);

function bounds(ref?: RefObject<View | null>) {
  return ref?.current ? measureInWindow(ref.current) : undefined;
}

/** Both layouts stay mounted until the destination has painted. Only the
 * selected, decoded frame can start a handoff. A newer route invalidates any
 * pending native measurements or completions, even on a return to the same ID. */
export function useRunStage(visible: boolean, enabled: boolean, first: boolean) {
  const reduced = useMotionReduced();
  const { width, height } = useWindowDimensions();
  const box = useRef<View>(null);
  const serial = useRef(0);
  const slots = useRef<Slots>({});
  const cue = useRef<Cue | undefined>(undefined);
  const path = useSharedValue<Path>(REST);
  const phase = useSharedValue<number>(visible ? 1 : 0);
  const [stamp, setStamp] = useState<Stamp>();
  const [retained, setRetained] = useState(visible);
  if (visible && !retained) setRetained(true);
  const last = useRef({ visible, enabled, width, height, reduced });
  const settle = useCallback((id: number, shown: boolean) => {
    if (serial.current !== id) return;
    setStamp(undefined);
    setRetained(shown);
  }, []);
  const play = useCallback(
    (intent: Cue, layout?: Path, carry?: Stamp) => {
      if (intent.serial !== serial.current) return;
      cue.current = undefined;
      if (layout) {
        setStamp(carry);
        path.set(layout);
      }
      const end = intent.show ? 1 : 0;
      const id = intent.serial;
      const duration = Math.abs(phase.get() - end) * (layout?.duration ?? path.get().duration);
      if (duration < 1) {
        phase.set(end);
        settle(id, end === 1);
        return;
      }
      phase.set(
        withTiming(end, { duration, easing: Easing.linear }, (done) => {
          if (done) scheduleOnRN(settle, id, end === 1);
        }),
      );
    },
    [settle, phase, path],
  );
  const run = useCallback(
    function measure() {
      const next = cue.current;
      if (!next || next.measuring) return;
      const { create, results, chip, proof } = slots.current;
      if (!(next.show ? results : create)?.ready) return;
      next.measuring = true;
      void Promise.all([bounds(create?.box), bounds(results?.box), bounds(chip), bounds(proof), bounds(box)]).then(
        async ([a, b, from, to, base]) => {
          if (next !== cue.current) return;
          if (slots.current.create !== create || slots.current.results !== results) {
            next.measuring = false;
            measure();
            return;
          }
          const same = !!create?.key && create.key === results?.key && create.uri === results.uri;
          const layout = composition(a, b, same, next.first, next.show);
          if (layout.kind === 'pair' && next.first && next.show) {
            const match = await relatedPrints(create?.uri, results?.uri, true);
            if (next !== cue.current) return;
            if (slots.current.create !== create || slots.current.results !== results) {
              next.measuring = false;
              measure();
              return;
            }
            if (match) layout.kind = 'expose';
          }
          const carry =
            layout.kind === 'hold' && !next.first && base && from && to && results?.uri
              ? { from, to, base, uri: results.uri }
              : undefined;
          play(next, { ...layout, carrying: !!carry }, carry);
        },
      );
    },
    [play],
  );
  const stage = useMemo<Stage>(
    () => ({
      phase,
      path,
      bind: (part, surface) => {
        slots.current[part] = surface;
        run();
        return () => {
          if (slots.current[part] === surface) delete slots.current[part];
        };
      },
      show: (part, key) => {
        const surface = slots.current[part];
        if (surface && surface.key === key) {
          surface.ready = true;
          run();
        }
      },
      tag: (part, ref) => {
        slots.current[part] = ref;
        return () => {
          if (slots.current[part] === ref) delete slots.current[part];
        };
      },
    }),
    [phase, path, run],
  );
  useLayoutEffect(() => {
    const previous = last.current;
    last.current = { visible, enabled, width, height, reduced };
    const reset =
      previous.width !== width ||
      previous.height !== height ||
      previous.enabled !== enabled ||
      previous.reduced !== reduced;
    if (!reset && visible === previous.visible) return;
    const id = ++serial.current;
    cue.current = undefined;
    if (reset || reduced || !enabled) {
      phase.set(visible ? 1 : 0);
      settle(id, visible);
      return;
    }

    const next = { serial: id, show: visible, first: visible && first, measuring: false };
    cancelAnimation(phase);
    const position = phase.get();
    if (position > 0 && position < 1) {
      // Use the same measured path in reverse. No rebound to the start.
      play(next);
    } else if (position === Number(visible)) {
      settle(id, visible);
    } else {
      cue.current = next;
      run();
    }
  }, [width, height, visible, first, reduced, enabled, phase, play, run, settle]);
  useLayoutEffect(
    () => () => {
      serial.current++;
      cue.current = undefined;
    },
    [],
  );
  const editorLayer = useAnimatedStyle(() => ({ opacity: enabled && phase.get() >= 1 ? 0 : 1 }));
  return {
    box,
    editorLayer,
    stage: enabled ? stage : null,
    retain: enabled && !reduced && retained,
    stamp: stamp && enabled ? <ProofTransfer stamp={stamp} phase={phase} path={path} /> : null,
  };
}

function ProofTransfer({ stamp, phase, path }: { stamp: Stamp; phase: Stage['phase']; path: Stage['path'] }) {
  const { from, to, base, uri } = stamp;
  const size = Math.max(t.icon.nav, to.width - t.layout.status);
  const a = from.x + 18 - base.x,
    b = from.y + from.height / 2 - base.y;
  const x = to.x + to.width / 2 - base.x - a,
    y = to.y + to.height / 2 - base.y - b;
  const pose = useAnimatedStyle(() => {
    const d = path.get();
    const time = timeOnPath(phase.get(), d);
    const r = Easing.bezierFn(0.38, 0.04, 0.15, 1)(Math.min(1, time / 343));
    const p = d.reveal ? r : 1 - r;
    const arc = Math.sin(Math.PI * p);
    return {
      opacity: d.carrying && time < 343 ? 1 : 0,
      transform: [
        { translateX: x * p - arc * 6 },
        { translateY: y * p },
        { scale: 0.48 + 0.52 * p + 0.17 * arc },
        { rotate: (d.reveal ? -7 : 7) * arc + 'deg' },
      ],
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          position: 'absolute',
          top: b - size * 0.625,
          left: a - size * 0.5,
          width: size,
          aspectRatio: 4 / 5,
          borderRadius: t.radius.small,
          overflow: 'hidden',
        },
        pose,
      ]}
    >
      <Image style={StyleSheet.absoluteFill} source={{ uri }} contentFit="cover" />
    </Animated.View>
  );
}

/** A ref to the native, untransformed box doubles as the viewer's origin. */
export function usePlate(part: Plate, box: RefObject<View | null>, key?: string, uri?: string, wait = false) {
  const stage = useContext(RunStage);
  const phase = stage?.phase,
    path = stage?.path;
  const latest = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    if (latest.current !== key) latest.current = undefined;
    return stage?.bind(part, { box, key, ready: !wait || !key || latest.current === key, uri });
  }, [stage, key, uri, box, part, wait]);
  const shown = useCallback(() => {
    latest.current = key;
    stage?.show(part, key);
  }, [stage, part, key]);
  const style = useAnimatedStyle(() => (phase && path ? platePose(phase.get(), path.get(), part) : {}));
  // Reanimated observes shared values, not dependencies hidden inside an
  // arbitrary callback passed as a prop. Expose a tracked clock to the mask.
  const exposure = useDerivedValue(() => (path && phase && path.get().kind === 'expose' ? phase.get() : 1));
  return {
    shown,
    style,
    exposure,
    ready: () => !phase || (part === 'results' ? phase.get() >= 0.9 : phase.get() <= 0.1),
  };
}

export function useRunRow(part: Plate, index: number) {
  const { path, phase } = useContext(RunStage) ?? {};
  return useAnimatedStyle(() => {
    if (!phase || !path) return {};
    const pose = sectionPose(phase.get(), path.get(), part, index);
    return { ...pose, pointerEvents: pose.opacity >= 0.9 ? 'auto' : 'none' };
  });
}

export function usePrintTag(mark: Marker, enabled = true) {
  const box = useRef<View>(null);
  const stage = useContext(RunStage);
  const phase = stage?.phase,
    path = stage?.path;
  useLayoutEffect(() => (enabled ? stage?.tag(mark, box) : undefined), [stage, mark, enabled]);
  const style = useAnimatedStyle(() => {
    if (!enabled || !phase || !path) return {};
    const layout = path.get(),
      p = phase.get(),
      elapsed = timeOnPath(p, layout);
    if (layout.carrying && elapsed < 343 && p > 0 && p < 1) return { opacity: 0 };
    if (mark === 'chip') return { opacity: Math.max(0, 1 - p * 3) };
    return { opacity: 1 };
  });
  return { box, style };
}
