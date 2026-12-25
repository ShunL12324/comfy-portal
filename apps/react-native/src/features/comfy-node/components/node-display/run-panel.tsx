import { CloseButton } from '@/components/ui/design-system/close-button';
import { usePageGutter } from '@/hooks/use-device-layout';
import { Action, Title, useDesign } from '@/components/ui/design-system/primitives';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { KeyboardStickyView } from 'react-native-keyboard-controller';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type PanelProps = {
  visible: boolean;
  covered?: boolean;
  step?: string;
  page: object;
  splitWidth?: number;
  rail?: number;
  heading?: ReactNode;
  search?: ReactNode;
  children: ReactNode;
  onClose: () => void;
  beforeClose?: () => boolean;
  onApply?: () => boolean;
  applyLabel?: string;
  contentHeight?: number;
};
const settle = { duration: t.motion.enter, easing: Easing.bezier(...t.easing.enter), reduceMotion: ReduceMotion.Never };
const leave = { duration: t.motion.base, easing: Easing.bezier(...t.easing.exit), reduceMotion: ReduceMotion.Never };

/**
 * An in-place panel shares the route's numeric drafts, node forms and
 * underlying scroll position. On a tablet only the inspector column changes.
 */
export function RunPanel({
  visible,
  step,
  covered = false,
  page,
  splitWidth,
  rail = 0,
  heading,
  search,
  children,
  onClose,
  beforeClose,
  onApply,
  applyLabel,
  contentHeight,
}: PanelProps) {
  const c = useDesign();
  const gutter = usePageGutter();
  const { height, width } = useWindowDimensions();
  const { top, bottom } = useContentInsets();
  const { left, right } = useSafeAreaInsets();
  const reduced = useMotionReduced();
  const compact = splitWidth === undefined;
  const limit = top + t.layout.status;
  const framed = compact && rail > 0;
  const side = framed
    ? Math.max(0, Math.min(t.sidebar.panelInset, (width - left - right - rail - t.sidebar.inspector) / 2))
    : 0;
  const inset = framed ? limit : compact ? Math.max(limit, height * 0.13) : top;
  const measured =
    heading && compact && contentHeight
      ? Math.max(limit, height - contentHeight - t.layout.inset - t.height.action)
      : inset;
  const span = Math.max(1, height - inset);
  const active = visible && !covered;
  const moving = active && compact;
  const y = useSharedValue(0);
  const start = useSharedValue(0);
  const closing = useSharedValue(false);
  const applied = useSharedValue(false);
  const owner = useMemo(() => ({ page, visible, active, step }), [page, visible, active, step]);
  const current = useRef<{ owner: typeof owner; onClose: () => void } | null>(null);
  useLayoutEffect(() => {
    current.current = { owner, onClose };
    return () => {
      current.current = null;
    };
  }, [owner, onClose]);
  // Guard even a finish already posted to JS: a fast back/forward to the
  // same node is a different presentation and must not close twice.
  const finish = useCallback(() => {
    if (current.current?.owner !== owner || !owner.active) return;
    const done = current.current.onClose;
    current.current = null;
    done();
  }, [owner]);
  const previous = useRef<typeof owner | undefined>(undefined);
  useLayoutEffect(() => {
    const entering = moving && !previous.current?.visible && !reduced;
    const pending = previous.current === owner && closing.get();
    previous.current = owner;
    cancelAnimation(y);
    closing.set(false);
    applied.set(false);
    y.set(entering ? span : 0);
    if (entering) y.set(withTiming(0, settle));
    else if (pending) finish();
  }, [moving, visible, owner, span, reduced, finish, closing, applied, y]);
  const close = useCallback(() => {
    if (!moving || reduced) return finish();
    if (closing.get()) return;
    closing.set(true);
    y.set(
      withTiming(span, leave, (ok) => {
        if (ok) scheduleOnRN(finish);
      }),
    );
  }, [moving, reduced, finish, closing, span, y]);

  const request = useCallback(() => {
    if (current.current?.owner !== owner || closing.get()) return;
    if (!beforeClose || beforeClose()) close();
    else y.set(reduced ? 0 : withTiming(0, settle));
  }, [owner, closing, beforeClose, close, y, reduced]);
  const gesture = usePanelDrag(
    moving,
    span,
    closing,
    applied,
    start,
    y,
    finish,
    reduced,
    beforeClose ? request : undefined,
  );
  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const shade = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - y.get() / Math.max(1, height - measured)) }));

  return (
    <View
      style={[StyleSheet.absoluteFill, { display: visible && (!framed || !covered) ? 'flex' : 'none' }]}
      pointerEvents={active ? 'box-none' : 'none'}
      accessibilityViewIsModal={compact && active}
      accessibilityElementsHidden={!active}
      importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
      onAccessibilityEscape={request}
    >
      {compact && (
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.shade }, shade]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={request} accessible={false} />
        </Animated.View>
      )}
      <Animated.View
        testID="run-panel"
        style={[
          {
            position: 'absolute',
            right: framed ? right + side : 0,
            bottom: 0,
            ...(compact ? { left: framed ? left + rail + side : 0 } : { width: splitWidth + right }),
            top: measured,
            backgroundColor: c.card,
            paddingLeft: compact && !framed ? left : 0,
            paddingRight: framed ? 0 : right,
            borderTopLeftRadius: compact ? t.radius.sheet : 0,
            borderTopRightRadius: compact ? t.radius.sheet : 0,
            overflow: 'hidden',
          },
          sheet,
        ]}
      >
        <GestureDetector gesture={gesture}>
          <View
            collapsable={false}
            testID="run-panel-handle"
            style={{ paddingLeft: gutter, paddingRight: gutter - (heading ? t.layout.rowY : t.layout.related) }}
          >
            {compact && (
              <View style={{ alignItems: 'center', justifyContent: 'center', height: t.layout.inset }}>
                <View
                  style={{
                    backgroundColor: c.line,
                    width: t.sheet.indicatorWidth,
                    height: t.layout.label,
                    borderRadius: t.radius.pill,
                  }}
                />
              </View>
            )}
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: t.layout.related,
                minHeight: t.height.action,
                paddingBottom: t.layout.related,
              }}
            >
              {heading ?? (
                <Title accessibilityRole="header" style={[t.sheet.title, { flex: 1 }]}>
                  Nodes
                </Title>
              )}
              <CloseButton testID={active ? 'app-bar-back' : undefined} onPress={request} />
            </View>
          </View>
        </GestureDetector>
        {!!search && <View style={{ paddingHorizontal: gutter, paddingTop: t.layout.badgeY }}>{search}</View>}
        {children}
        {!!heading && (
          <KeyboardStickyView
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: c.card,
              paddingHorizontal: gutter,
              paddingTop: t.layout.rowY,
              paddingBottom: Math.max(bottom, t.layout.field),
              flexDirection: 'row',
              gap: t.layout.related,
              alignItems: 'center',
            }}
            offset={{ opened: Math.max(0, bottom - t.layout.field) }}
          >
            <View style={{ flex: 1 }}>
              <Action
                testID="run-apply"
                kind="primary"
                fill
                onPress={() => {
                  if (current.current?.owner !== owner || closing.get() || applied.get()) return;
                  if (!onApply || onApply()) {
                    applied.set(true);
                    close();
                  }
                }}
              >
                {applyLabel ?? 'Apply'}
              </Action>
            </View>
          </KeyboardStickyView>
        )}
      </Animated.View>
    </View>
  );
}

function usePanelDrag(
  moving: boolean,
  span: number,
  closing: SharedValue<boolean>,
  applied: SharedValue<boolean>,
  start: SharedValue<number>,
  y: SharedValue<number>,
  finish: () => void,
  reduced: boolean,
  request?: () => void,
) {
  return useMemo(
    () =>
      Gesture.Pan()
        .enabled(moving)
        .maxPointers(1)
        .activeOffsetY([-t.layout.label, t.layout.label])
        .failOffsetX([-t.layout.section, t.layout.section])
        .onBegin(() => {
          if (applied.get()) return;
          // The finger can catch a panel on the very first rebound frame.
          cancelAnimation(y);
          closing.set(false);
          start.set(y.get());
        })
        .onUpdate((event) => {
          if (!applied.get()) y.set(Math.max(0, Math.min(span, start.get() + event.translationY)));
        })
        .onFinalize((event, success) => {
          if (closing.get()) return;
          const distance = y.get();
          const dismiss =
            success &&
            event.velocityY > -350 &&
            (distance > Math.min(122, span * 0.52) || (distance > 29 && event.velocityY > 570));
          if (dismiss && request) {
            scheduleOnRN(request);
            return;
          }
          if (dismiss) {
            closing.set(true);
            if (reduced) scheduleOnRN(finish);
            else
              y.set(
                withTiming(span, leave, (ok) => {
                  if (ok) scheduleOnRN(finish);
                }),
              );
          } else y.set(reduced ? 0 : withTiming(0, settle));
        }),
    [moving, span, closing, applied, start, y, finish, reduced, request],
  );
}
