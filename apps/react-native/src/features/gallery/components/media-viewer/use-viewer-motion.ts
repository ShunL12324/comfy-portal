import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { type View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import {
  Extrapolation,
  ReduceMotion,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { designTokens as t } from '@/constants/design-tokens';
import { showToast } from '@/utils/toast';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { viewerImageRect } from './viewer-layout';
import { knownAspect } from './media-aspect';
import { dragExposure, shouldDismiss, type MediaViewerItem } from './media-viewer-utils';
import { isRectVisible, lerpRect, measureInWindow, offsetRect, type Rect, type Size } from './transition-geometry';

const FALLBACK_SCALE = 0.92;
const BAR_FROM = 0.67;
const FLIGHT_IMAGE_WAIT = 150;
const PAGE_WAIT = 400;
function workCurve(p: number) {
  'worklet';
  return 1 - (1 - p) ** 3.5;
}
function remainingTime(ms: number, distance: number) {
  'worklet';
  return Math.round(ms * (0.35 + 0.65 * distance));
}
const EMPTY_RECT: Rect = { x: 0, y: 0, width: 0, height: 0 };

interface ViewerMotion {
  current?: MediaViewerItem;
  size?: Size;
  area?: Size;
  rootRef: RefObject<View | null>;
  getOriginRect?: (item: MediaViewerItem) => Promise<Rect | undefined>;
  originFit?: 'contain' | 'cover';
  resultPresence?: SharedValue<number>;
  presented?: boolean;
  resume?: () => void;
  onImagePresented?: (item: MediaViewerItem) => void;
  onClose: () => void;
  zoomed: boolean;
  blocked: boolean;
}

/** An overlay within a form sheet can have a different origin from the grid's window. */
async function tileRect({ current, size, rootRef, getOriginRect }: ViewerMotion) {
  const root = rootRef.current;
  if (!size || !getOriginRect || !root?.measureInWindow || current?.kind !== 'image') return;
  const [tile, own] = await Promise.all([getOriginRect(current), measureInWindow(root)]);
  if (!tile || !own || root !== rootRef.current) return;
  const local = offsetRect(tile, -own.x, -own.y);
  return isRectVisible(local, { x: 0, y: 0, ...size }) ? local : undefined;
}

/**
 * A fitted result scales its actual page. A cropped grid tile needs a temporary
 * cover image until the page can take over.
 * The pager, the image and the bar share a single timeline, so Back can reverse it in place.
 */
export function useViewerMotion(props: ViewerMotion) {
  const { current, size, zoomed, blocked } = props;
  const reduced = useMotionReduced();
  const [closing, setClosing] = useState(false);
  const width = size?.width ?? 0;
  const height = size?.height ?? 0;
  const uri = current?.uri;
  const fitted = props.originFit === 'contain';
  const flightUri = !fitted && !reduced && props.getOriginRect && current?.kind === 'image' ? uri : undefined;
  const latest = useRef({ ...props, reduced });
  const phase = useRef<'waiting' | 'opening' | 'open' | 'closing' | 'closed'>('waiting');
  const revision = useRef(0);
  const decoded = useRef(false);
  const pageShown = useRef(false);
  const pagerVisible = useRef(false);
  const covered = useRef(false);
  const waiting = useRef<() => void>(undefined);
  const displayed = useRef<() => void>(undefined);
  const handoffTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const localPresence = useSharedValue(reduced && !props.resume ? 1 : 0);
  const paired = !!props.resultPresence;
  const presence = props.resultPresence ?? localPresence;
  const [displayedPage, setDisplayedPage] = useState<{ image: string; assetId?: string }>();
  const flying = useSharedValue(false);
  const anchored = useSharedValue(false);
  const refreshAnchor = useRef(false);
  const handoff = useSharedValue(1);
  const fromRect = useSharedValue<Rect>(EMPTY_RECT);
  const toRect = useSharedValue<Rect>(EMPTY_RECT);
  const restScale = useSharedValue(FALLBACK_SCALE);
  const dismissing = useSharedValue(false);

  // A recycled native view may never call its measurement callback. Never block
  // opening or closing on it. Only the current direction owns a pending wait.
  const waitFor = useCallback(
    <T>(work: Promise<T>) =>
      new Promise<T | undefined>((resolve) => {
        const finish = (value?: T) => {
          if (waiting.current !== finish) return;
          waiting.current = undefined;
          displayed.current = undefined;
          clearTimeout(timer);
          resolve(value);
        };
        const timer = setTimeout(finish, FLIGHT_IMAGE_WAIT);
        waiting.current = finish;
        work.then(finish, () => finish());
      }),
    [],
  );

  const stopWaiting = useCallback(() => {
    revision.current++;
    waiting.current?.();
    clearTimeout(handoffTimer.current);
  }, []);

  const coverOrigin = useCallback(() => {
    const target = latest.current;
    if (!pagerVisible.current || phase.current === 'closed') return;
    const visibleCopy = pageShown.current || (target.originFit !== 'contain' && decoded.current && flying.get());
    if (covered.current || !visibleCopy || !target.getOriginRect || !target.current || !target.onImagePresented) return;
    covered.current = true;
    target.onImagePresented(target.current);
  }, [flying]);

  const onPagerVisible = useCallback(() => {
    // The wrapper stays opaque across page changes. Each image still needs
    // its own matching native display event before it can cover its result.
    pagerVisible.current = true;
    coverOrigin();
  }, [coverOrigin]);

  const showPager = useCallback(() => {
    if (phase.current !== 'open') return;
    clearTimeout(handoffTimer.current);
    handoff.set(1);
    flying.set(false);
    coverOrigin();
  }, [coverOrigin, flying, handoff]);

  const refresh = useCallback(
    (image: string, assetId?: string) => {
      const target = latest.current;
      // A neighbour may have decoded before it became current. Measure its
      // newly selected frame once the results pager has committed its index.
      if (refreshAnchor.current && !target.reduced && target.getOriginRect) {
        refreshAnchor.current = false;
        const ticket = revision.current;
        void Promise.resolve()
          .then(() => tileRect(target))
          .then((frame) => {
            const live = latest.current;
            const aspect = knownAspect(image, assetId);
            if (
              !frame ||
              !aspect ||
              !live.size ||
              ticket !== revision.current ||
              phase.current !== 'open' ||
              presence.get() < 1
            )
              return;
            fromRect.set(frame);
            toRect.set(viewerImageRect(aspect, live.size, live.area));
            anchored.set(true);
          });
      }
    },
    [fromRect, toRect, anchored, presence],
  );
  const onFlightDisplay = useCallback(
    (image: string, assetId?: string) => {
      const target = latest.current;
      if (
        !target.getOriginRect ||
        target.current?.uri !== image ||
        target.current.assetId !== assetId ||
        target.reduced
      )
        return;
      decoded.current = true;
      refresh(image, assetId);
      displayed.current?.();
    },
    [refresh],
  );

  const onFlightLoad = useCallback(
    (image: string, aspect: number, assetId?: string) => {
      const target = latest.current;
      if (
        phase.current === 'opening' &&
        !target.reduced &&
        target.size &&
        image === target.current?.uri &&
        target.current.assetId === assetId
      ) {
        toRect.set(viewerImageRect(aspect, target.size, target.area));
      }
    },
    [toRect],
  );

  const onPageDisplay = useCallback(
    (image: string, assetId?: string) => {
      const target = latest.current;
      if (image !== target.current?.uri || target.current.assetId !== assetId || phase.current === 'closed') return;
      pageShown.current = true;
      if ((target.resultPresence || target.resume) && phase.current === 'waiting') setDisplayedPage({ image, assetId });
      if (target.originFit === 'contain') {
        refresh(image, assetId);
        displayed.current?.();
      }
      showPager();
    },
    [showPager, refresh],
  );

  const landed = useCallback(() => {
    if (phase.current !== 'opening') return;
    phase.current = 'open';
    if (!flying.get() || pageShown.current) showPager();
    else handoffTimer.current = setTimeout(showPager, PAGE_WAIT);
  }, [flying, showPager]);

  const open = useCallback(async () => {
    const target = latest.current;
    const { current: item, size: bounds } = target;
    if (!bounds || !item) return;
    phase.current = 'opening';
    const ticket = ++revision.current;
    const tile = await waitFor(tileRect(target));
    if (ticket !== revision.current) return;
    const ready = target.originFit === 'contain' ? pageShown : decoded;
    if (tile && !ready.current) {
      await waitFor(
        new Promise<void>((resolve) => {
          displayed.current = resolve;
        }),
      );
      if (ticket !== revision.current) return;
    }
    if (tile && ready.current) {
      fromRect.set(tile);
      anchored.set(true);
      toRect.set(
        viewerImageRect(knownAspect(item.uri, item.assetId) ?? tile.width / tile.height, bounds, latest.current.area),
      );
      handoff.set(0);
      flying.set(true);
    }
    presence.set(
      withTiming(
        1,
        { duration: t.motion.exposeWork, easing: workCurve, reduceMotion: ReduceMotion.Never },
        (finished) => {
          if (finished) scheduleOnRN(landed);
        },
      ),
    );
  }, [flying, fromRect, handoff, landed, presence, toRect, waitFor, anchored]);

  const finishClose = useCallback(() => {
    if (phase.current !== 'closing') return;
    phase.current = 'closed';
    stopWaiting();
    latest.current.onClose();
  }, [stopWaiting]);

  const requestClose = useCallback(
    async (swipe: boolean) => {
      if (phase.current === 'closing' || phase.current === 'closed') return;
      const target = latest.current;
      if (swipe && (target.zoomed || target.blocked)) {
        dismissing.set(false);
        if (!target.reduced) resumeOpening(presence, landed);
        return;
      }
      const reversing = phase.current === 'opening';
      phase.current = 'closing';
      stopWaiting();
      const ticket = revision.current;
      setClosing(true);
      dismissing.set(true);
      if (
        target.reduced ||
        !target.size ||
        !target.current ||
        ((reversing || target.resultPresence) && presence.get() <= 0)
      ) {
        if (target.resultPresence) presence.set(0);
        finishClose();
        return;
      }
      const { size: bounds, current: item } = target;
      const fraction = presence.get();
      const duration = remainingTime(t.motion.returnWork, fraction);
      // A partial drag owns these endpoints. A second measurement at release
      // would change the target after the user's hand already revealed it.
      if (!reversing && fraction >= 1) {
        const aspect = knownAspect(item.uri, item.assetId);
        const ready = target.originFit === 'contain' ? pageShown.current : decoded.current;
        const tile = !target.zoomed && aspect && ready ? await waitFor(tileRect(target)) : undefined;
        if (ticket !== revision.current) return;
        if (tile && aspect) {
          fromRect.set(tile);
          const full = viewerImageRect(aspect, bounds, target.area);
          toRect.set(full);
          handoff.set(0);
          flying.set(true);
        } else {
          flying.set(false);
          anchored.set(false);
          handoff.set(1);
          restScale.set(swipe || target.zoomed ? 1 : FALLBACK_SCALE);
        }
      }
      presence.set(
        withTiming(0, { duration, easing: workCurve, reduceMotion: ReduceMotion.Never }, (finished) => {
          if (finished) scheduleOnRN(finishClose);
        }),
      );
    },
    [
      anchored,
      dismissing,
      finishClose,
      landed,
      flying,
      fromRect,
      handoff,
      presence,
      restScale,
      stopWaiting,
      toRect,
      waitFor,
    ],
  );
  const close = useCallback(() => void requestClose(false), [requestClose]);
  const closeFromSwipe = useCallback(() => void requestClose(true), [requestClose]);
  const onPageError = useCallback(
    (image: string, assetId?: string) => {
      const target = latest.current;
      if (
        !target.resultPresence ||
        phase.current !== 'waiting' ||
        image !== target.current?.uri ||
        assetId !== target.current.assetId
      )
        return;
      close();
      showToast.error('Could not open image');
    },
    [close],
  );

  useLayoutEffect(() => {
    phase.current = 'waiting';
    return () => {
      phase.current = 'closed';
      stopWaiting();
    };
  }, [stopWaiting]);

  useLayoutEffect(() => {
    const previous = latest.current;
    latest.current = { ...props, reduced };
    const newItem = previous.current?.uri !== uri || previous.current?.assetId !== current?.assetId;
    const changed = newItem || previous.size !== size;
    // A new run can replace Results while the viewer still shows the old file.
    // The flying copy disappears with its origin, even when URI and size are unchanged.
    const lostOrigin = !!previous.getOriginRect && !props.getOriginRect;
    if (newItem || reduced || lostOrigin) decoded.current = false;
    const resized = previous.area?.width !== props.area?.width || previous.area?.height !== props.area?.height;
    if (changed || lostOrigin || (reduced && !previous.reduced)) {
      anchored.set(false);
      refreshAnchor.current = !reduced && !lostOrigin && phase.current === 'open';
    } else if (resized && size && current && !reduced) {
      const ratio = knownAspect(current.uri, current.assetId);
      if (ratio) toRect.set(viewerImageRect(ratio, size, props.area));
    }
    if (newItem) pageShown.current = false;
    if (newItem || lostOrigin) covered.current = false;
    if (phase.current === 'closed') return;
    // A native Modal can lay out and Expo Image can decode before its window
    // is presented. Neither alone may take an already visible result away.
    // This includes Reduce Motion, which skips travel, not image readiness.
    if ((paired || props.resume) && phase.current === 'waiting') {
      if ((paired && !props.presented) || !size || !current) return;
      if (current.kind === 'image' && (displayedPage?.image !== uri || displayedPage?.assetId !== current.assetId))
        return;
    }
    if (phase.current === 'waiting' && props.resume) {
      phase.current = 'open';
      presence.set(1);
      showPager();
      refreshAnchor.current = !reduced && !!props.getOriginRect;
      if (current) refresh(current.uri, current.assetId);
      props.resume();
      return;
    }
    const invalidated = (changed || lostOrigin) && phase.current !== 'waiting';
    if (invalidated || (reduced && (!previous.reduced || phase.current !== 'open'))) {
      stopWaiting();
      // Detaching the result behind an open viewer must not interrupt an active touch.
      if (phase.current === 'closing') {
        presence.set(0);
        finishClose();
      } else {
        phase.current = 'open';
        presence.set(1);
        showPager();
      }
    } else if (phase.current === 'waiting' && size && uri) {
      void open();
    }
  });

  const dismissGesture = useDismissGesture(
    !zoomed && !blocked && !closing,
    height,
    reduced,
    dismissing,
    closeFromSwipe,
    presence,
    landed,
  );
  const backdropStyle = useAnimatedStyle(() => {
    const k = presence.get();
    return { opacity: k * k * (3 - 2 * k) };
  });
  const mediaStyle = useAnimatedStyle(() => {
    if (fitted && (flying.get() || (anchored.get() && presence.get() < 1))) {
      // Both endpoints contain the whole image. Transform the already drawn
      // page around its centre without resizing or re-decoding the image.
      const end = toRect.get();
      const shown = presence.get();
      const rect = lerpRect(fromRect.get(), end, shown);
      return {
        opacity: paired && shown <= 0 ? 0 : 1,
        transform: [
          { translateY: rect.y + (rect.height - height) / 2 },
          { translateX: rect.x + (rect.width - width) / 2 },
          { scale: rect.width / end.width },
        ],
      };
    }
    // A grid cell is cropped. Scrub the decoded cover itself while the
    // pager stays mounted and invisible, then return it to the user at 1.
    if (flying.get() || (anchored.get() && presence.get() < 1))
      return { opacity: flying.get() ? handoff.get() : 0, transform: [{ translateY: 0 }, { scale: 1 }] };
    const shown = presence.get();
    return {
      opacity: shown,
      transform: [{ translateY: 0 }, { scale: interpolate(shown, [0, 1], [restScale.get(), 1]) }],
    };
  });
  // Expo Image can report onDisplay before the UI thread has applied the
  // pager transform. The fitted page is opaque from its first moving frame.
  // A fade or Reduce Motion instead takes over at full opacity.
  useAnimatedReaction(
    () => presence.get() === 1 || (flying.get() && presence.get() > 0),
    (visible, previous) => {
      if (visible && !previous) scheduleOnRN(onPagerVisible);
    },
  );
  const flightStyle = useAnimatedStyle(() => {
    const shown = presence.get();
    const rect = lerpRect(fromRect.get(), toRect.get(), shown);
    return {
      opacity: flying.get() ? 1 - handoff.get() : anchored.get() && shown < 1 ? 1 : 0,
      left: rect.x,
      top: rect.y,
      // iOS Expo Image will not decode a zero-sized source. Give the
      // transparent stand-in a real frame before waiting for onDisplay.
      width: rect.width || width,
      height: rect.height || height,
      borderRadius: interpolate(shown, [0, 1], [t.radius.control, 0]),
    };
  });
  const chromeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(presence.get(), [BAR_FROM, BAR_FROM + 1 / 3.25], [0, 1], Extrapolation.CLAMP),
  }));
  return {
    closing,
    close,
    flightUri,
    onFlightLoad,
    onFlightDisplay,
    onPageDisplay,
    onPageError,
    dismissGesture,
    backdropStyle,
    mediaStyle,
    flightStyle,
    chromeStyle,
    progress: presence,
  };
}

/** An interrupted Results opening resumes from the frame under the finger.
 * A simultaneous zoom or horizontal turn can also veto a release on JS. */
function resumeOpening(entering: SharedValue<number>, landed: () => void) {
  'worklet';
  const shown = entering.get();
  if (shown >= 1) {
    scheduleOnRN(landed);
    return;
  }
  if (shown <= 0) return;
  entering.set(
    withTiming(
      1,
      {
        duration: remainingTime(t.motion.exposeWork, 1 - shown),
        easing: workCurve,
        reduceMotion: ReduceMotion.Never,
      },
      (finished) => {
        if (finished) scheduleOnRN(landed);
      },
    ),
  );
}

/** Only an upward single-finger pan may take the pager. A failed or
 * interrupted recognition always puts the page back under the bar. */
function useDismissGesture(
  enabled: boolean,
  height: number,
  reduced: boolean,
  dismissing: SharedValue<boolean>,
  closeFromSwipe: () => void,
  entering: SharedValue<number>,
  landed: () => void,
) {
  const startZoom = useSharedValue(1);
  const furthest = useSharedValue(0);
  const previous = useSharedValue(0);
  const reversing = useSharedValue(false);
  return useMemo(
    () =>
      Gesture.Pan()
        .enabled(enabled && height > 0)
        .maxPointers(1)
        .activeOffsetY(-t.print.rowTiny)
        .failOffsetX([-t.layout.field, t.layout.field])
        .onStart(() => {
          if (dismissing.get()) return;
          // The same fraction drives the photograph, the dimmer and the actual
          // editor button. Catch either opening or spring-back at its live frame.
          const k = entering.get();
          startZoom.set(k);
          if (k > 0 && k < 1) entering.set(k);
          furthest.set(0);
          previous.set(0);
          reversing.set(false);
        })
        .onUpdate((event) => {
          if (dismissing.get()) return;
          const dy = event.translationY;
          const y = Math.min(0, dy);
          if (!reduced) {
            const start = startZoom.get();
            if (start > 0)
              entering.set(
                dy > 0 ? Math.min(1, start + dy / Math.min(170, height * 0.23)) : start * dragExposure(y, height),
              );
          }
          furthest.set(Math.min(furthest.get(), y));
          if (y - furthest.get() > 12) reversing.set(true);
          if (reversing.get() && y < previous.get() - 3) {
            reversing.set(false);
            furthest.set(y);
          }
          previous.set(y);
        })
        .onEnd((event, success) => {
          if (dismissing.get()) return;
          const y = Math.min(0, event.translationY);
          const returning = reversing.get() || y - furthest.get() > 12;
          furthest.set(0);
          if (success && !returning && shouldDismiss(y, event.velocityY, height)) {
            dismissing.set(true);
            scheduleOnRN(closeFromSwipe);
          } else if (!reduced) resumeOpening(entering, landed);
        }),
    [enabled, height, reduced, dismissing, closeFromSwipe, startZoom, furthest, previous, reversing, entering, landed],
  );
}
