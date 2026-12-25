import { useMotionReduced } from '@/components/ui/design-system/interaction-motion';
import { useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { measureInWindow, type Rect } from '@/features/gallery/components/media-viewer/transition-geometry';
import { WorkflowPrint } from '@/features/workflow/components/workflow-print';
import { Image } from 'expo-image';
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, interpolate, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

interface Print {
  workflow: string;
  uri?: string;
}
interface TicketProps extends Print {
  at?: RefObject<View | null>;
  capture?: () => void;
}
export function Ticket({ workflow, uri, at, capture }: TicketProps) {
  const c = useDesign();
  return (
    <View
      ref={at}
      collapsable={false}
      onLayout={capture}
      style={{
        width: t.print.ticketWidth,
        height: t.print.ticketHeight,
        padding: t.layout.badgeY,
        borderRadius: t.print.ticketRadius,
        backgroundColor: c.onMedia,

        shadowColor: c.media,
        shadowOpacity: 0.13,
        shadowRadius: 5,
        shadowOffset: { width: 0, height: 3 },
      }}
    >
      <View style={{ overflow: 'hidden', borderRadius: t.print.ticketPhotoRadius, flex: 1 }}>
        {uri ? (
          <Image source={{ uri }} contentFit="cover" style={StyleSheet.absoluteFill} />
        ) : (
          <WorkflowPrint id={workflow} />
        )}
      </View>
    </View>
  );
}

export function receiptRoute(surface: Rect, ticket: Rect, badge: Rect) {
  const x = ticket.x + ticket.width / 2 - surface.x,
    y = ticket.y + ticket.height / 2 - surface.y;
  const target = badge.x + badge.width / 2 - surface.x;
  return {
    x,
    y,
    dx: target - x,
    dy: badge.y + badge.height / 2 - surface.y - y,
    rail: Math.min(surface.width - t.layout.section, Math.max(x, target) + 40) - x,
  };
}
type Flight = Print & ReturnType<typeof receiptRoute> & { id: string };
function FlyingTicket({ flight, finish }: { flight: Flight; finish: (id: string) => void }) {
  const { x, y, dx, dy, rail, id } = flight;
  const p = useSharedValue(0);
  useLayoutEffect(() => {
    p.set(
      withTiming(1, { duration: 565, easing: Easing.bezier(0.32, 0.06, 0.28, 1) }, (finished) => {
        if (finished) scheduleOnRN(finish, id);
      }),
    );
  }, [p, finish, id]);
  const pose = useAnimatedStyle(() => {
    const k = p.get();
    const stops = [0, 0.18, 0.31, 0.51, 0.74, 0.91, 1];
    return {
      opacity: Math.min(1, (1 - k) / 0.09),
      transform: [
        { translateX: interpolate(k, stops, [0, 0.45 * dx, 0.89 * dx, rail, dx + 0.66 * (rail - dx), dx, dx]) },
        {
          translateY: interpolate(k, stops, [0, -0.08 * Math.abs(dy), 0.21 * dy, 0.51 * dy, 0.83 * dy, 0.977 * dy, dy]),
        },
        { rotate: interpolate(k, stops, [0, 8, 10, 6, -5, -6, 0]) + 'deg' },
        { scale: interpolate(k, stops, [1, 1.46, 1.72, 1.62, 1.28, 0.89, 0.48]) },
      ],
    };
  });
  return (
    <Animated.View
      testID="run-flight"
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ position: 'absolute', left: x - t.print.ticketWidth / 2, top: y - t.print.ticketHeight / 2 }, pose]}
    >
      <Ticket workflow={flight.workflow} uri={flight.uri} />
    </Animated.View>
  );
}

/** Measure the posted ticket, in the same native window as the queue. A rejected
 * or unacknowledged POST cannot animate. Never transfer into a newly opened run. */
export function useReceipt(workflow: string, uri?: string) {
  const root = useRef<View>(null),
    queue = useRef<View>(null),
    ticket = useRef<View>(null);
  const reduced = useMotionReduced();
  const { width, height } = useWindowDimensions();
  const [flight, setFlight] = useState<Flight>();
  const [landed, setLanded] = useState<string>();
  const route = useRef<Promise<ReturnType<typeof receiptRoute> | undefined> | undefined>(undefined);
  const owner = useRef<string | undefined>(undefined);
  const capture = useCallback(() => {
    const surface = root.current,
      to = queue.current,
      from = ticket.current;
    if (reduced || !surface || !to || !from) return;
    route.current = Promise.all([surface, from, to].map((view) => measureInWindow(view))).then(([bounds, a, b]) =>
      bounds && a && b ? receiptRoute(bounds, a, b) : undefined,
    );
  }, [reduced]);
  const finish = useCallback((id: string) => {
    if (owner.current !== id) return;
    owner.current = undefined;
    setFlight(undefined);
    setLanded(id);
  }, []);
  const reset = useCallback(() => {
    route.current = undefined;
    owner.current = undefined;
    setFlight(undefined);
  }, []);
  const start = useCallback(
    (id: string) => {
      const current = route.current;
      route.current = undefined;
      owner.current = id;
      if (reduced || !current) return finish(id);
      void current.then((line) => {
        if (owner.current !== id) return;
        if (!line || !root.current || !queue.current) return finish(id);
        setFlight({ ...line, id, uri, workflow });
      });
    },
    [finish, reduced, uri, workflow],
  );
  useLayoutEffect(() => {
    if (owner.current) finish(owner.current);
    route.current = undefined;
    return () => {
      route.current = undefined;
    };
  }, [width, height, reduced, finish]);
  useLayoutEffect(
    () => () => {
      owner.current = undefined;
    },
    [],
  );
  return {
    root,
    queue,
    start,
    reset,
    landed,
    post: { at: ticket, capture, workflow, uri },
    overlay: flight ? <FlyingTicket key={flight.id} flight={flight} finish={finish} /> : null,
  };
}
