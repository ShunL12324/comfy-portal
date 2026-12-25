import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designColors, designTokens as t } from '@/constants/design-tokens';
import { useResolvedTheme } from '@/store/theme';
import {
  isRectVisible,
  lerpRect,
  measureInWindow,
  type Rect,
} from '@/features/gallery/components/media-viewer/transition-geometry';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { withOpacity } from '@/utils/color';
import { WorkflowPrint } from './workflow-print';

// Only the pixels needed for this one movement leave their owning screen.
// An Expo Router parameter is never trusted to locate or identify a print.
type Place = 'shelf' | 'cover' | 'result' | 'source';
export const workflowPlate = (serverId: string, workflowId: string, revision?: string) =>
  JSON.stringify([serverId, workflowId, revision]);
interface Endpoint {
  place: Place;
  id: string;
  uri?: string;
  pattern?: string;
}
interface Box extends Rect {
  radius: number;
}
interface Slot extends Endpoint {
  featured: boolean;
  measure: () => Promise<Box | undefined>;
  cover: (hidden: boolean, start?: Box) => void;
}
type Reveal = (release?: () => void) => void;
interface Ticket {
  serial: number;
  work: Endpoint;
  from: Box;
  depart?: () => void;
  land?: Slot;
  measuring?: Slot;
  to?: Box;
  viewer: boolean;
  prior?: Box;
  restore?: Reveal;
}
interface Art {
  context?: Relay;
  register: ReactNode;
  covered: boolean;
  start?: Box;
  loaded: () => void;
  failed: () => void;
}

const opposite: Record<Place, Place> = { shelf: 'cover', cover: 'shelf', source: 'result', result: 'source' };
const same = (a: Endpoint, b: Endpoint) =>
  a.id === b.id && a.place === b.place && a.uri === b.uri && a.pattern === b.pattern;
const navTimeout = 875;
const decodeTimeout = 240;

export function travelTime(to: Place, from: Box, end: Box, prior?: Box) {
  if (to === 'source') return 365;
  if (to === 'result')
    return (
      155 +
      160 * Math.min(1, Math.abs(end.width - from.width) / Math.max(1, Math.abs(end.width - (prior ?? from).width)))
    );
  return Math.abs(from.y - end.y) > (to === 'shelf' ? 175 : 180)
    ? to === 'shelf'
      ? 340
      : 375
    : to === 'shelf'
      ? 290
      : 300;
}

interface Relay {
  entrance: (id: string) => Box | undefined;
  enter: (from: Endpoint, go: () => void, viewer?: Rect) => void;
  register: (s: Slot) => () => void;
  updated: (s: Slot, ok: boolean) => void;
  stop: () => void;
  resumeViewer: (id: string, uri: string, rect: Rect, reveal: Reveal) => void;
  pop: (id: string, place: 'cover' | 'source', go: () => void) => void;
}
const Context = createContext<Relay | null>(null);
export function usePrintRelay() {
  return useContext(Context);
}

// No navigation subscription or React state change for a grid full of images.
// Only a focused screen offers a landing. Hidden back-stack pages cannot claim it.
function Registration({ relay, slot }: { relay: Relay; slot: Slot }) {
  useFocusEffect(useCallback(() => relay.register(slot), [relay, slot]));
  return null;
}
export function usePrintSlot(
  place: Place,
  id: string | undefined,
  uri: string | undefined,
  view: RefObject<View | null>,
  radius: number,
  options: { featured?: boolean; pattern?: string; frame?: () => Promise<Rect | undefined> } = {},
): Art {
  const { featured = false, frame, pattern } = options;
  const context = usePrintRelay();
  const latest = useRef(frame);
  useLayoutEffect(() => {
    latest.current = frame;
  }, [frame]);
  const [start, setStart] = useState<Box>();
  const cached = useRef<string>(undefined);
  const identity = uri && JSON.stringify([id, uri]);
  const offered = !!context && !!id && (!!uri || !!pattern || place === 'cover');
  const slot = useMemo<Slot | undefined>(
    () =>
      !offered
        ? undefined
        : {
            place,
            id,
            uri,
            pattern,
            featured,
            cover: (hidden, origin) => setStart(hidden ? origin : undefined),
            measure: async () => {
              const node = view.current;
              const rect = latest.current ? await latest.current() : node ? await measureInWindow(node) : undefined;
              return rect && node && node === view.current ? { ...rect, radius } : undefined;
            },
          },
    [offered, id, uri, pattern, place, featured, radius, view],
  );
  useLayoutEffect(() => {
    if (cached.current !== identity) cached.current = undefined;
    if (slot && identity && cached.current === identity) {
      context?.updated(slot, true);
    }
    return () => {
      if (slot) slot.cover(false);
    };
  }, [slot, context, identity]);
  const update = useCallback(
    (ok: boolean) => {
      cached.current = ok ? identity : undefined;
      if (slot) {
        context?.updated(slot, ok);
      }
    },
    [identity, slot, context],
  );
  const loaded = useCallback(() => update(true), [update]);
  const failed = useCallback(() => update(false), [update]);
  return {
    context: context ?? undefined,
    register: offered ? <Registration relay={context} slot={slot!} /> : null,
    covered: !!start,
    start,
    loaded,
    failed,
  };
}

type Progress = SharedValue<number>;
interface StageSettings {
  width: number;
  height: number;
  reduced: boolean;
}
export function PrintRelay({ children }: { children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  const reduced = useMotionReduced();
  const [ticket, show] = useState<Ticket>();
  const progress = useSharedValue(0);
  const bridge = useMemo(() => createRelay(progress, show), [progress]);
  useLayoutEffect(() => {
    bridge.resize({ width, height, reduced });
  }, [width, height, reduced, bridge]);
  useLayoutEffect(() => () => bridge.dispose(), [bridge]);
  return (
    <Context.Provider value={bridge}>
      {children}
      {ticket && (
        <Overprint key={ticket.work.uri ?? ticket.work.pattern} ticket={ticket} progress={progress} bridge={bridge} />
      )}
    </Context.Provider>
  );
}

/** Stack and modal presentations change on different frames. Only decoded
 * photos or locally drawn covers can leave the shelf. Never hold a tap for
 * a network fetch, or send an image to an unrelated destination. */
export function createRelay(progress: Progress, show: (v?: Ticket) => void) {
  const decoded = new WeakSet<Slot>();
  const visits = new WeakMap<Slot, boolean>();
  let settings: StageSettings = { width: 0, height: 0, reduced: true };
  const live = new Set<Slot>();
  let active: Ticket | undefined;
  let serial = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: (() => void) | undefined;
  const stop = (resume = true) => {
    serial++;
    if (timer) clearTimeout(timer);
    const next = pending;
    pending = undefined;
    if (active) {
      cancelAnimation(progress);
      active.land?.cover(false);
      if (resume) active.restore?.();
      active = undefined;
      show();
    }
    if (resume) next?.();
  };
  const visible = (frame: Rect) => isRectVisible(frame, { x: 0, y: 0, ...settings });
  const finish = (id: number) => {
    if (id !== serial) return;
    const resume = active?.restore;
    if (!resume) return stop();
    // Leave the final image in place while iOS re-presents the viewer.
    // onDisplay releases it. A missed image event must not obscure the stack.
    active!.restore = undefined;
    clearTimeout(timer);
    timer = setTimeout(() => finish(id), navTimeout);
    resume(() => finish(id));
  };
  const locate = (work: Endpoint) =>
    Array.from(live)
      .reverse()
      .find((s) => same(work, s));
  const ready = async (s: Slot) => {
    const moving = active;
    if (
      !moving ||
      moving.depart ||
      (moving.viewer && moving.work.place === 'result') ||
      moving.to ||
      !same(moving.work, s) ||
      !decoded.has(s) ||
      s === moving.measuring ||
      !live.has(s)
    )
      return;

    moving.measuring = s;
    const end = await s.measure().catch(() => undefined);
    if (moving !== active || moving.measuring !== s) return;
    moving.measuring = undefined;
    if (!live.has(s)) return;
    if (!end || !visible(end)) {
      stop();
      return;
    }
    moving.land = s;
    visits.set(s, moving.viewer);
    moving.to = end;
    clearTimeout(timer);
    s.cover(true, moving.from);
    show({ ...moving });
  };
  const decode = (id: number, ok: boolean) => {
    const moving = active;
    if (!moving?.depart || moving.serial !== id) return;
    if (!ok) {
      stop();
      return;
    }
    const go = moving.depart;
    pending = undefined;
    moving.depart = undefined;
    clearTimeout(timer);
    timer = setTimeout(() => finish(id), navTimeout);
    show({ ...moving });
    go();
    // Newly mounted slots register when focused. A parent page returning
    // from native-stack may have received focus before its layout pass.
    requestAnimationFrame(() => {
      if (active !== moving) return;
      const matched = locate(moving.work);
      if (matched) void ready(matched);
    });
  };
  const enter: Relay['enter'] = (address, go, viewer) => {
    if (pending) return;
    const slot = locate(address);
    const backToViewer = address.place === 'source' && !!slot && visits.get(slot);
    const liveFlight = active?.to && active.land === slot;
    const prior = liveFlight ? active?.to : undefined;
    const rollback =
      active && active.to && liveFlight
        ? {
            ...lerpRect(active.from, active.to, progress.get()),
            radius: active.from.radius + (active.to.radius - active.from.radius) * progress.get(),
          }
        : undefined;
    stop(false);
    if (settings.reduced || (!address.uri && !address.pattern) || (!viewer && (!slot || !decoded.has(slot)))) {
      go();
      return;
    }
    const id = serial;
    const launch = (from?: Box) => {
      if (id !== serial) return;
      if (!viewer && slot && !live.has(slot)) {
        stop(false);
        return;
      }
      if (!from || !visible(from)) {
        stop();
        return;
      }
      progress.set(0);
      active = {
        serial: id,
        work: { ...address, place: opposite[address.place] },
        from,
        depart: go,
        viewer: !!viewer || !!backToViewer,
        prior,
      };
      show({ ...active });
      if (rollback || address.pattern) decode(id, true);
    };
    pending = go;
    timer = setTimeout(() => finish(id), decodeTimeout);
    if (viewer) launch({ ...viewer, radius: 0 });
    else if (rollback) launch(rollback);
    else if (slot) void slot.measure().then(launch, () => finish(id));
  };
  const resumeViewer: Relay['resumeViewer'] = (id, uri, rect, reveal) => {
    const moving = active;
    if (
      !moving ||
      !moving.viewer ||
      moving.depart ||
      moving.to ||
      !same(moving.work, { place: 'result', id, uri }) ||
      !visible(rect)
    ) {
      if (moving?.viewer && moving.work.place === 'result') stop();
      reveal();
      return;
    }
    clearTimeout(timer);
    moving.restore = reveal;
    moving.to = { ...rect, radius: 0 };
    show({ ...moving });
  };
  const register = (s: Slot) => {
    live.add(s);
    if (s.pattern) decoded.add(s);
    const landing = active?.work;
    if (
      landing &&
      (s.place === 'cover' || s.place === 'shelf') &&
      landing.place === s.place &&
      landing.id === s.id &&
      !same(landing, s)
    ) {
      // This workflow already shows a different output. Let the page
      // introduce it in place rather than waiting for an impossible match.
      stop(false);
    } else {
      void ready(s);
    }
    return () => {
      live.delete(s);
      if (active?.land === s) stop();
    };
  };
  const pop: Relay['pop'] = (id, place, go) => {
    const slot = Array.from(live)
      .reverse()
      .find((s) => s.place === place && s.id === id);
    if (slot && visits.has(slot)) enter(slot, go);
    else {
      stop(false);
      go();
    }
  };
  const updated = (s: Slot, ok: boolean) => {
    if (ok) {
      decoded.add(s);
      void ready(s);
    } else {
      decoded.delete(s);
      if (active && same(active.work, s) && live.has(s)) stop();
    }
  };
  return {
    entrance: (id: string) => (active?.work.place === 'cover' && active.work.id === id ? active.from : undefined),
    register,
    resumeViewer,
    updated,
    enter,
    pop,
    decode,
    resize: (value: StageSettings) => {
      settings = value;
      stop();
    },
    stop: () => stop(),
    finish,
    dispose: () => stop(false),
  };
}

function Overprint({
  ticket,
  progress,
  bridge,
}: {
  ticket: Ticket;
  progress: Progress;
  bridge: ReturnType<typeof createRelay>;
}) {
  const { from, to, serial, work, viewer, depart, prior } = ticket;
  const { finish } = bridge;
  const c = designColors[useResolvedTheme()];
  const end = to ?? from;
  const holdBackdrop = !viewer && work.place === 'cover';
  const [settled, setSettled] = useState<number>();
  const [landed, setLanded] = useState<number>();
  const bounds = useAnimatedStyle(() => {
    const k = progress.get();
    const { x, y, width, height } = lerpRect(from, end, k);
    return { left: x, top: y, width, height, borderRadius: from.radius + (end.radius - from.radius) * k };
  });
  const shade = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, (progress.get() - 0.4) / 0.52)) }));
  useLayoutEffect(() => {
    if (depart || !holdBackdrop) return;
    let cancelled = false;
    let second: number | undefined;
    // Keep the paper backdrop through the native-stack swap frame after routing
    // into the editor so the home shelf never bleeds through when `to` resolves early.
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        if (!cancelled) setSettled(serial);
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(first);
      if (second !== undefined) cancelAnimationFrame(second);
    };
  }, [depart, holdBackdrop, serial]);
  useLayoutEffect(() => {
    if (!to || !holdBackdrop) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      if (!cancelled) setLanded(serial);
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [to, holdBackdrop, serial]);
  useLayoutEffect(() => {
    if (!to) return;
    progress.set(
      withTiming(
        1,
        { duration: travelTime(work.place, from, to, prior), easing: Easing.bezier(0.19, 0.82, 0.22, 1) },
        (done) => {
          if (done) scheduleOnRN(finish, serial);
        },
      ),
    );
  }, [from, to, progress, work.place, finish, serial, prior]);
  const tone = t.studio.printShadow;
  const covering = !to || (holdBackdrop && (settled !== serial || landed !== serial));
  return (
    <View
      testID="print-relay"
      pointerEvents={!to && !viewer ? 'auto' : 'none'}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        StyleSheet.absoluteFill,
        {
          opacity: depart ? 0 : 1,
          backgroundColor:
            viewer && work.place === 'result' ? c.media : covering ? (viewer ? c.media : c.paper) : 'transparent',
        },
      ]}
    >
      <Animated.View style={[{ position: 'absolute', overflow: 'hidden' }, bounds]}>
        {work.pattern ? (
          <WorkflowPrint id={work.pattern} />
        ) : (
          <Image
            source={{ uri: work.uri }}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            cachePolicy="memory-disk"
            onDisplay={() => bridge.decode(serial, true)}
            onError={() => bridge.decode(serial, false)}
          />
        )}
        {work.place === 'shelf' && ticket.land?.featured && (
          <Animated.View style={[StyleSheet.absoluteFill, { top: t.studio.shadowTop }, shade]}>
            <LinearGradient
              style={StyleSheet.absoluteFill}
              colors={[withOpacity(tone, 0), withOpacity(tone, 0.3), withOpacity(tone, 0.72)]}
              locations={[0, 0.46, 1]}
            />
          </Animated.View>
        )}
      </Animated.View>
    </View>
  );
}
