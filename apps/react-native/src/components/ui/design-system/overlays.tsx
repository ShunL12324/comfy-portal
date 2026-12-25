import {
  BackHandler,
  Platform,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import Animated, {
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import {
  BottomSheetModal,
  BottomSheetBackdrop,
  BottomSheetFooter,
  BottomSheetHandle,
  BottomSheetScrollView,
  KEYBOARD_STATUS,
  type BottomSheetBackdropProps,
  type BottomSheetBackgroundProps,
  type BottomSheetFooterProps,
  type BottomSheetHandleProps,
  useBottomSheetInternal,
} from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { View as Box } from '@/components/ui/view';

import { Action, ActionRow, Copy, SheetSurfaceProvider, Title, useDesign } from './primitives';
import { MetaLine } from './sheet-content';
import { spokenMeta, type MetaPart } from './sheet-content-rules';
import { ChevronLeft, ChevronRight, Trash2, type PortalIcon } from '@/constants/icons';
import { CloseButton, closeButtonOutset } from './close-button';
import { ControlDensityProvider } from './control-density';
import { PressSurface } from './press-surface';
import { sheetDragBand } from './touch';
import { destructiveActionKind, sheetFrame, sheetMaxHeight, sheetGutter } from './overlay-rules';
import { useMotionReduced } from './use-motion-reduced';
import { SheetInputProvider, useSheetInput } from './use-sheet-input';
import { useSheetPresence } from './use-sheet-presence';
import { enterSheetStack, isTopSheet, leaveSheetStack, useSheetLayerState } from './sheet-stack';
import { useHeadingFocus } from './use-heading-focus';

/**
 * Overlays: the one modal Sheet, its header and action row, the destructive entry,
 * option rows, and the shared appearance, scrim, stacking, width and Android back handling.
 */

// The sheet and its handle meet on the same surface, including during a theme change.
function useSheetAppearance() {
  const c = useDesign();
  return {
    backgroundStyle: {
      backgroundColor: c.card,
      borderTopLeftRadius: t.radius.sheet,
      borderTopRightRadius: t.radius.sheet,
      borderBottomLeftRadius: 0,
      borderBottomRightRadius: 0,
    },
    handleStyle: {
      height: t.sheet.handleHeight,
      padding: 0,
      justifyContent: 'center' as const,
      // The sheet owns the full corner arc. A shorter opaque handle would
      // clip its own smaller arc into the sides of that curve.
      backgroundColor: 'transparent',
    },
    handleIndicatorStyle: {
      backgroundColor: c.line,
      width: t.sheet.indicatorWidth,
      height: t.sheet.indicatorHeight,
    },
  };
}

/**
 * Each sheet owns its backdrop gestures. The stationary root scrim supplies the colour. A tap is a
 * Cancel unless the sheet is locked; `onPress` replaces it (a dirty form asks before it discards).
 */
export function useSheetBackdrop(dismissible = true, onPress?: () => void) {
  return useCallback(
    (props: BottomSheetBackdropProps) => <SheetScrim {...props} dismissible={dismissible} onPress={onPress} />,
    [dismissible, onPress],
  );
}

function SheetScrim({
  dismissible,
  onPress,
  ...props
}: BottomSheetBackdropProps & { dismissible: boolean; onPress?: () => void }) {
  return (
    <BottomSheetBackdrop
      {...props}
      appearsOnIndex={0}
      disappearsOnIndex={-1}
      opacity={t.opacity.scrim}
      style={[props.style, { backgroundColor: 'transparent' }]}
      pressBehavior={onPress || !dismissible ? 'none' : 'close'}
      onPress={dismissible ? onPress : undefined}
    />
  );
}

/**
 * A modal sheet's surface and grabber as components rather than styles: they render inside the sheet,
 * where its content reads the theme, so a sheet open during a theme switch never keeps its old surface
 * under the new ink (P3).
 */
export function SheetBackground({ style }: BottomSheetBackgroundProps) {
  const { backgroundStyle } = useSheetAppearance();
  return <Box pointerEvents="none" style={[style, backgroundStyle]} />;
}

/** A single grabber with a centred drag extension over the title.
 * Back and the right-hand controls remain completely tappable. */
export function SheetHandle(props: BottomSheetHandleProps) {
  const { handleStyle, handleIndicatorStyle } = useSheetAppearance();
  return (
    <Box style={{ height: sheetDragBand.drawn }}>
      <BottomSheetHandle {...props} style={handleStyle} indicatorStyle={handleIndicatorStyle} />
      <Box
        testID="sheet-drag-reach"
        collapsable={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          position: 'absolute',
          width: t.sheet.dragWidth,
          alignSelf: 'center',
          top: sheetDragBand.drawn,
          height: sheetDragBand.reach,
        }}
      />
    </Box>
  );
}

/**
 * A push moves the intact parent out of view, not out of the tree. Only the sheet
 * at the bottom of the stack dims the page. Its native index drives the first
 * presentation and last dismissal, independent of any intermediate push or pop.
 */
export function useSheetLayer(outputs?: {
  animatedIndex?: SharedValue<number>;
  animatedPosition?: SharedValue<number>;
}) {
  const id = useId();
  const localIndex = useSharedValue(-1);
  const localPosition = useSharedValue(0);
  const animatedIndex = outputs?.animatedIndex ?? localIndex;
  const animatedPosition = outputs?.animatedPosition ?? localPosition;
  const containerComponent = useMemo(
    () => sheetLayer(id, animatedIndex, animatedPosition),
    [id, animatedIndex, animatedPosition],
  );
  useEffect(() => () => leaveSheetStack(id), [id]);
  const onAnimate = useCallback(
    (_from: number, to: number) => (to >= 0 ? enterSheetStack(id) : leaveSheetStack(id)),
    [id],
  );
  const enter = useCallback(() => enterSheetStack(id), [id]);
  const leave = useCallback(() => leaveSheetStack(id), [id]);
  return { id, animatedIndex, animatedPosition, containerComponent, onAnimate, enter, leave };
}

function sheetLayer(id: string, index: SharedValue<number>, position: SharedValue<number>) {
  return function SheetLayer({ children }: React.PropsWithChildren) {
    const { covered, root } = useSheetLayerState(id);
    const { height, width } = useWindowDimensions();
    const { left, right } = useSafeAreaInsets();
    const frame = sheetFrame(width, left, right);
    const c = useDesign();
    const reduced = useMotionReduced();
    const hidden = useSharedValue(covered ? 1 : 0);
    useEffect(() => {
      const target = covered ? 1 : 0;
      hidden.set(reduced ? target : withTiming(target, { duration: t.motion.fast, reduceMotion: ReduceMotion.Never }));
    }, [covered, hidden, reduced]);
    // Gorhom reports the sheet top including its inset. Move only the visible
    // height, following keyboard and rotation changes without measuring content.
    const panel = useAnimatedStyle(() => ({
      transform: [{ translateY: hidden.get() * Math.max(0, height - position.get()) }],
    }));
    // Distinguish two adjacent grabbers without darkening the page a second time.
    // This tint travels with the paper, starting exactly at its rounded top.
    const shade = useAnimatedStyle(() => ({
      opacity: hidden.get(),
      transform: [{ translateY: position.get() }],
    }));
    const scrim = useAnimatedStyle(() => ({
      opacity: Math.min(1, Math.max(0, index.get() + 1)),
    }));
    return (
      <>
        {root && (
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.shade }, scrim]} />
        )}
        <Animated.View
          pointerEvents={covered ? 'none' : 'box-none'}
          accessibilityElementsHidden={covered}
          importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
          style={[StyleSheet.absoluteFill, panel]}
        >
          {children}
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              frame,
              { backgroundColor: c.shade, borderTopLeftRadius: t.radius.sheet, borderTopRightRadius: t.radius.sheet },
              shade,
            ]}
          />
        </Animated.View>
      </>
    );
  };
}

/**
 * A dirty Form or Editor never loses its edits silently (sheets.md §2.8): drag is off while it is dirty,
 * and a backdrop tap or Android back asks first. `request` is what those call; Discard closes the sheet
 * once the question has gone, Keep editing returns to the edits.
 */
export function useDiscardGuard(dirty: boolean, close: () => void) {
  const [asking, setAsking] = useState(false);
  const discarding = useRef(false);
  const request = useCallback(() => (dirty ? setAsking(true) : close()), [dirty, close]);
  const confirm = (
    <DiscardChangesConfirm
      open={asking}
      onKeep={() => setAsking(false)}
      onDiscard={() => {
        discarding.current = true;
        setAsking(false);
      }}
      onDismiss={() => {
        if (!discarding.current) return;
        discarding.current = false;
        close();
      }}
    />
  );
  return { asking, request, confirm };
}

function DiscardChangesConfirm({
  open,
  onKeep,
  onDiscard,
  onDismiss,
}: {
  open: boolean;
  onKeep: () => void;
  onDiscard: () => void;
  onDismiss: () => void;
}) {
  return (
    <Sheet open={open} onClose={onKeep} onDismiss={onDismiss} title="Discard changes?" stackBehavior="push">
      <Copy muted style={{ ...t.studio.compact, lineHeight: t.leading.section }}>
        Your edits in this sheet are lost.
      </Copy>
      <Box style={{ paddingTop: t.layout.related }}>
        <SheetActions confirmation onCancel={onKeep} cancelLabel="Keep editing">
          <Action fill kind="primary" destructive onPress={onDiscard}>
            Discard
          </Action>
        </SheetActions>
      </Box>
    </Sheet>
  );
}

/**
 * Android back and Web Escape use the same dismissal guard as a backdrop tap.
 * DOM listeners run in registration order, so only the top layer may handle Escape.
 */
export function useSheetBackHandler(id: string, active: boolean, close: () => void) {
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!active) return;
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return;
      const handleKey = (event: KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !isTopSheet(id)) return;
        event.preventDefault();
        if (!event.repeat) closeRef.current();
      };
      document.addEventListener('keydown', handleKey, true);
      return () => document.removeEventListener('keydown', handleKey, true);
    }
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      closeRef.current();
      return true;
    });
    return () => listener.remove();
  }, [active, id]);
}

/** The frame a modal sheet takes: the window on phones, 540 wide and centred on a regular-width window. */
export function useSheetFrame() {
  const { width } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  return sheetFrame(width, left, right);
}

/**
 * The one sheet header: Back (a step inside the sheet), the compact title, an optional trailing tool
 * (a tonal icon action such as Refresh), the round Close (`CloseButton`), then an optional
 * muted description. Never a Done or Save. A Details sheet names the thing: `leading` is its
 * tile beside the title and `meta` its one line of facts under it; the title then takes up to two
 * lines. A screen reader lands on the title when the header appears.
 */
export function SheetHeader({
  title,
  description,
  onBack,
  trailing,
  onClose,
  leading,
  meta,
  titleEllipsize = 'tail',
}: {
  title: string;
  description?: React.ReactNode;
  onBack?: () => void;
  trailing?: React.ReactNode;
  /** The same cancellation action used by a backdrop tap or a drag. */
  onClose?: () => void;
  /** The thing's `IdentityTile`, after Back. */
  leading?: React.ReactNode;
  /** Facts about the thing, words in sans and values in mono, joined with " · ". */
  meta?: MetaPart[];
  /** `middle` for a filename, so its extension stays in view. */
  titleEllipsize?: 'tail' | 'middle';
}) {
  const identity = !!leading || !!meta;
  // Wait for the sheet to rise so the announcement isn't cut by presentation.
  const titleRef = useHeadingFocus<React.ComponentRef<typeof Title>>(title, t.motion.enter);
  return (
    <Box style={{ gap: t.layout.label }}>
      <Box style={{ flexDirection: 'row', alignItems: 'center', gap: identity ? t.layout.field : t.layout.related }}>
        {onBack && (
          // The glyph, not its 44-point target, sits on the sheet's inset.
          <Box style={{ marginLeft: -(t.height.touch - t.icon.small) / 2 }}>
            <Action kind="text" icon={ChevronLeft} label="Back" onPress={onBack} />
          </Box>
        )}
        {leading}
        <Box style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
          <Title
            ref={titleRef}
            style={t.sheet.title}
            compact
            accessibilityRole="header"
            accessibilityHint={meta ? spokenMeta(meta) : undefined}
            numberOfLines={identity ? 2 : undefined}
            ellipsizeMode={titleEllipsize}
          >
            {title}
          </Title>
          {meta ? <MetaLine parts={meta} /> : null}
        </Box>
        {trailing}
        {onClose && (
          // The circle, not its 44-point target, sits on the sheet's inset.
          <Box style={{ marginRight: -closeButtonOutset }}>
            <CloseButton testID="sheet-close" onPress={onClose} />
          </Box>
        )}
      </Box>
      {!!description && (typeof description === 'string' ? <Copy muted>{description}</Copy> : description)}
    </Box>
  );
}

/**
 * A pinned action row, only for the sheets on the allowlist (enforced by
 * `tokens/no-pinned-sheet-footer`): a commit that must stay in view over content that changes under
 * it, such as a connection form or multiple picker's counted commit or the full-height editor's Cancel and Save. Every
 * other sheet ends its scroll content with its actions, in the sheet's own layer, so they move with
 * it. What a footer holds never depends on the keyboard, and a destructive entry never goes in one.
 * It shares the sheet surface, with a 1-point rule on top while content lies under it (`covered`, from
 * `useSheetFooterRule`). Gorhom positions it above the keyboard; the scroll view reserves its measured
 * height with `enableFooterMarginAdjustment`, so the last row scrolls clear.
 */
function SheetFooter({
  onLayout,
  children,
  covered = false,
  ...props
}: PropsWithChildren<
  BottomSheetFooterProps & {
    onLayout: (event: LayoutChangeEvent) => void;
    /** Content lies under the footer: draw its top rule. */
    covered?: boolean;
  }
>) {
  const c = useDesign();
  const insets = useSafeAreaInsets();
  const gutter = sheetGutter(useWindowDimensions().width);
  const { animatedPosition, animatedDetentsState, animatedKeyboardState } = useBottomSheetInternal();
  // Gorhom measures this surface for both the footer position and the list's trailing space.
  const safePadding = useAnimatedStyle(() => ({
    paddingBottom: Math.max(
      t.layout.related,
      animatedKeyboardState.get().status === KEYBOARD_STATUS.SHOWN ? 0 : insets.bottom,
    ),
  }));
  const { animatedFooterPosition } = props;
  const attachedFooterPosition = useDerivedValue(() => {
    const lowestOpenPosition = animatedDetentsState.get().detents?.[0];
    if (lowestOpenPosition === undefined) return animatedFooterPosition.get();
    // The stock footer cancels sheet translation to stick to the window edge.
    // Below the lowest open detent, undo that cancellation so entrance, drag
    // dismissal and exit carry the footer with the sheet as one rigid surface.
    return animatedFooterPosition.get() + Math.max(0, animatedPosition.get() - lowestOpenPosition);
  });
  return (
    <BottomSheetFooter {...props} animatedFooterPosition={attachedFooterPosition}>
      <Animated.View
        testID="sheet-fixed-actions"
        onLayout={onLayout}
        style={[
          {
            backgroundColor: c.card,
            borderTopWidth: 1,
            borderTopColor: covered ? c.subtle : c.card,
            paddingHorizontal: gutter,
            paddingTop: t.layout.related,
          },
          safePadding,
        ]}
      >
        <ActionRow>{children}</ActionRow>
      </Animated.View>
    </BottomSheetFooter>
  );
}

/**
 * Whether content lies under a pinned footer: true until the scroll view reaches its end (its bottom
 * padding already clears the footer). Spread `scrollProps` on the sheet's scroll view.
 */
function useSheetFooterRule() {
  const metrics = useRef({ offset: 0, viewport: 0, content: 0 });
  const [covered, setCovered] = useState(false);
  const update = useCallback((next: Partial<typeof metrics.current>) => {
    const m = Object.assign(metrics.current, next);
    const under = m.viewport > 0 && m.offset + m.viewport < m.content - 1;
    setCovered((prev) => (prev === under ? prev : under));
  }, []);
  const scrollProps = useMemo(
    () => ({
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) =>
        update({ offset: event.nativeEvent.contentOffset.y }),
      onContentSizeChange: (_width: number, height: number) => update({ content: height }),
      onLayout: (event: LayoutChangeEvent) => update({ viewport: event.nativeEvent.layout.height }),
    }),
    [update],
  );
  return { covered, scrollProps };
}

/**
 * The one action row of a sheet: Cancel first, then the commit (or two alternatives, the primary
 * last). Equal widths; when a label would wrap they stack full width, the last action on top.
 * Confirmations always use a full-width decision with a quiet escape below it.
 * Without `onCancel` the row holds only its children: dismissing the sheet is the Cancel.
 */
export function SheetActions({
  onCancel,
  cancelLabel = 'Cancel',
  cancelDisabled = false,
  confirmation = false,
  children,
}: React.PropsWithChildren<{
  onCancel?: () => void;
  cancelLabel?: string;
  cancelDisabled?: boolean;
  confirmation?: boolean;
}>) {
  if (confirmation) {
    return (
      <Box style={{ gap: t.layout.related }}>
        {children}
        {onCancel && (
          <Action testID="sheet-cancel" kind="text" fill disabled={cancelDisabled} onPress={onCancel}>
            {cancelLabel}
          </Action>
        )}
      </Box>
    );
  }
  return (
    <ActionRow>
      {onCancel && (
        <Action testID="sheet-cancel" kind="secondary" fill disabled={cancelDisabled} onPress={onCancel}>
          {cancelLabel}
        </Action>
      )}
      {children}
    </ActionRow>
  );
}

/**
 * A destructive entry in a form or details sheet (Delete environment, Remove connection): red on the
 * secondary (`boundary`) edge with a Trash glyph, full width, last in the sheet. It opens a
 * ConfirmDialog, whose action is the only red fill. A card on a page uses `fill={false}`.
 */
export function DestructiveAction({
  children,
  onPress,
  disabled,
  loading,
  fill = true,
  inline = false,
  icon = Trash2,
}: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  fill?: boolean;
  inline?: boolean;
  /** Trash for anything removed or destroyed; another glyph only for a reversible loss, e.g. EyeOff to hide. */
  icon?: PortalIcon | null;
}) {
  return (
    <Action
      kind={inline ? 'text' : destructiveActionKind('entry')}
      destructive
      fill={fill}
      icon={icon ?? undefined}
      disabled={disabled}
      loading={loading}
      onPress={onPress}
    >
      {children}
    </Action>
  );
}

/**
 * A row of an action-list sheet (where a file comes from, how to add a workflow): a glyph tile, the
 * label and an optional muted line. It draws no surface of its own: the rows of one choice sit in one
 * `ContentGroup`, a filled card with rules between them. `navigates`
 * adds a chevron for a row that opens a further step.
 */
export function SheetOption({
  icon: Icon,
  label,
  description,
  value,
  onPress,
  testID,
  navigates = false,
  destructive = false,
  disabled = false,
  accessibilityLabel,
}: {
  icon: PortalIcon;
  label: string;
  description?: string;
  value?: string;
  onPress: () => void;
  testID?: string;
  navigates?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const c = useDesign();
  const color = destructive ? c.danger : c.ink;
  return (
    <PressSurface
      accessibilityRole="button"
      testID={testID}
      accessibilityLabel={accessibilityLabel ?? [label, value].filter(Boolean).join(', ')}
      accessibilityHint={description}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      feedback="row"
      outerStyle={{ opacity: disabled ? t.opacity.disabled : 1 }}
      style={{
        minHeight: t.height.action,
        gap: t.layout.field,
        flexDirection: 'row',
        alignItems: 'center',
      }}
    >
      <Icon size={t.icon.large} strokeWidth={iconStroke(t.icon.large)} color={destructive ? c.danger : c.secondary} />
      <Box style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
        <Copy style={{ color }}>{label}</Copy>
        {!!description && (
          <Copy muted size="metadata">
            {description}
          </Copy>
        )}
      </Box>
      {!!value && (
        <Copy muted size="label">
          {value}
        </Copy>
      )}
      {navigates && <ChevronRight size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.muted} />}
    </PressSurface>
  );
}

/**
 * The modal sheet every Confirm, Form, Picker, Action-list and Details overlay uses
 *. It sizes to its content up to the window minus the top inset, is 540 wide
 * on a regular-width window, and closes on backdrop, drag and Android back unless `dismissible` is
 * false. A covered sheet slides under the one above it (`useSheetLayer`); a `dirty` one asks
 * before it discards (`useDiscardGuard`).
 *
 * It mounts when it opens and unmounts once dismissed, so a closed sheet costs nothing: a page can hold one
 * per row.
 */
export function Sheet(props: SheetProps) {
  const { mounted, finishDismissal } = useSheetPresence(props.open);
  return mounted ? <SheetHost {...props} finishDismissal={finishDismissal} /> : null;
}

type SheetProps = Omit<React.ComponentProps<typeof SheetHost>, 'finishDismissal'>;

function SheetHost({
  finishDismissal,
  open,
  onClose,
  title,
  description,
  trailing,
  dirty = false,
  footer,
  children,
  stackBehavior = 'switch',
  snapPoints,
  dismissible = true,
  instantExit = false,
  onDismiss,
  onBack,
  leading,
  meta,
  titleEllipsize,
}: {
  finishDismissal: () => boolean;
  open: boolean;
  onClose: () => void;
  title: string;
  /** Muted copy under the title. */
  description?: React.ReactNode;
  /** A tool at the end of the title row, e.g. a tonal Refresh. */
  trailing?: React.ReactNode;
  /** Unsaved edits: drag is off, and backdrop, Android back and Close ask "Discard changes?" first. */
  dirty?: boolean;
  /**
   * Actions pinned at the foot, only on the allowlist: a connection form or multiple picker's
   * counted commit over a list that changes under it. The same row order as `SheetActions`, riding the
   * keyboard, never destructive; the content reserves its height. Everything else puts its actions last
   * in `children`.
   */
  footer?: React.ReactNode;
  children: React.ReactNode;
  /** `push` whenever it opens from inside another overlay, so its Cancel returns there. */
  stackBehavior?: 'push' | 'switch' | 'replace';
  snapPoints?: (string | number)[];
  dismissible?: boolean;
  /** The next surface animates the selected item itself. Remove the sheet
   * in place, still waiting for the native dismissal before changing routes. */
  instantExit?: boolean;
  onDismiss?: () => void;
  /** A step inside the sheet: a back chevron before the title returns to the previous step. */
  onBack?: () => void;
  /** A Details sheet's identity: the thing's tile, its facts and how its name truncates (SheetHeader). */
  leading?: React.ReactNode;
  meta?: MetaPart[];
  titleEllipsize?: 'tail' | 'middle';
}) {
  const ref = useRef<BottomSheetModal>(null);
  const presented = useRef(false);
  const awaitingFirstSnap = useRef(false);
  const closeMotion = useRef<{ duration: number } | undefined>(undefined);
  const requestClose = useCallback(() => {
    if (closeMotion.current) ref.current?.close(closeMotion.current);
    else ref.current?.close();
  }, []);
  const reduced = useMotionReduced();
  const insets = useSafeAreaInsets();
  const { height, width } = useWindowDimensions();
  const gutter = sheetGutter(width);
  const frame = useSheetFrame();
  const layer = useSheetLayer();
  const { enter, leave } = layer;
  useEffect(() => {
    if (open) {
      presented.current = true;
      awaitingFirstSnap.current = true;
      enter();
      ref.current?.present();
    } else if (presented.current) {
      // Gorhom 5.2.14 cannot dismiss before the first presentation.
      presented.current = false;
      leave();
      closeMotion.current = instantExit ? { duration: 0 } : undefined;
      requestClose();
    }
  }, [open, enter, leave, instantExit, requestClose]);
  // Present schedules a native mount for the next frame. A file conversion
  // can fail before then, making the initial close a no-op. A late entrance
  // must never cover the error sheet or steal its back/keyboard handling.
  const animateLayer = layer.onAnimate;
  const handleAnimate = useCallback(
    (from: number, to: number) => {
      if (to < 0) awaitingFirstSnap.current = false;
      if (to < 0 || presented.current) animateLayer(from, to);
    },
    [animateLayer],
  );
  const handleChange = useCallback(
    (index: number) => {
      // A normal exit or a later layout change already has a close in
      // flight. Only the very first snap can need a deferred close.
      if (index < 0 || !awaitingFirstSnap.current) return;
      awaitingFirstSnap.current = false;
      if (!presented.current) requestClose();
    },
    [requestClose],
  );
  // The portal can keep the callback from the frame before the parent
  // closed. The ticket guards the opening, while the continuation must
  // see the committed state of that opening (e.g. Details → Parameters).
  const continuation = useRef({ onClose, onDismiss });
  useLayoutEffect(() => {
    continuation.current = { onClose, onDismiss };
  }, [onClose, onDismiss]);
  const handleDismiss = useCallback(() => {
    if (!finishDismissal()) return;
    const nativeDismissal = presented.current;
    presented.current = false;
    leave();
    const next = continuation.current;
    if (nativeDismissal) next.onClose();
    next.onDismiss?.();
  }, [finishDismissal, leave]);
  const guard = useDiscardGuard(dirty, onClose);
  useSheetBackHandler(layer.id, open && dismissible && !guard.asking, guard.request);
  const backdrop = useSheetBackdrop(dismissible, dirty ? guard.request : undefined);
  const rule = useSheetFooterRule();
  const {
    ref: revealRef,
    onScroll: revealScroll,
    onLayout: revealLayout,
    onFooterLayout,
    onFocus,
  } = useSheetInput(layer.id, open, !!footer);
  const renderFooter = useCallback(
    (props: BottomSheetFooterProps) => (
      <SheetFooter {...props} covered={rule.covered} onLayout={onFooterLayout}>
        {footer}
      </SheetFooter>
    ),
    [footer, rule.covered, onFooterLayout],
  );
  return (
    <ControlDensityProvider value="default">
      <BottomSheetModal
        ref={ref}
        accessible={false}
        onDismiss={handleDismiss}
        overrideReduceMotion={reduced ? ReduceMotion.Always : ReduceMotion.Never}
        footerComponent={footer ? renderFooter : undefined}
        onAnimate={handleAnimate}
        onChange={handleChange}
        containerComponent={layer.containerComponent}
        animatedIndex={layer.animatedIndex}
        animatedPosition={layer.animatedPosition}
        stackBehavior={stackBehavior}
        snapPoints={snapPoints}
        enableDynamicSizing={!snapPoints}
        maxDynamicContentSize={sheetMaxHeight(height, insets.top)}
        enablePanDownToClose={dismissible && !dirty}
        backdropComponent={backdrop}
        backgroundComponent={SheetBackground}
        handleComponent={SheetHandle}
        keyboardBehavior="interactive"
        keyboardBlurBehavior="restore"
        enableBlurKeyboardOnGesture
        topInset={insets.top}
        style={frame}
      >
        <BottomSheetScrollView
          {...(footer ? rule.scrollProps : null)}
          ref={revealRef}
          onLayout={(event: LayoutChangeEvent) => {
            revealLayout();
            if (footer) rule.scrollProps.onLayout(event);
          }}
          onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => {
            revealScroll(event);
            if (footer) rule.scrollProps.onScroll(event);
          }}
          enableFooterMarginAdjustment={!!footer}
          keyboardShouldPersistTaps="handled"
          // As in iOS sheets: scrolling the content (a search's results, a form) puts the keyboard away.
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: gutter,
            paddingBottom: footer ? t.layout.inset : Math.max(t.layout.inset, insets.bottom),
            gap: t.layout.field,
          }}
        >
          <SheetInputProvider value={onFocus}>
            <SheetSurfaceProvider value>
              <SheetHeader
                title={title}
                description={description}
                onBack={onBack}
                trailing={trailing}
                onClose={dismissible ? guard.request : undefined}
                leading={leading}
                meta={meta}
                titleEllipsize={titleEllipsize}
              />
              {children}
            </SheetSurfaceProvider>
          </SheetInputProvider>
        </BottomSheetScrollView>
      </BottomSheetModal>
      {dirty || guard.asking ? guard.confirm : null}
    </ControlDensityProvider>
  );
}
