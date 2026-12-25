import { Comparison, comparisonPair } from '@/features/generation/components/media-preview/result-compare';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { ViewerReturn, type ViewerOrigin } from './viewer-return';
import { useViewerSession } from './viewer-session';
import { ViewerToolLayer, type ViewerTool } from './viewer-tool';
import { ViewerReuse, type ReuseSlot } from './viewer-reuse';
import { usePrintRelay } from '@/features/workflow/components/print-relay';
import { viewerLayout, viewerImageRect } from './viewer-layout';
import { GlassScope, floatingSurfaces } from '@/components/ui/design-system/glass';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designColors, type DesignMode, designTokens as t } from '@/constants/design-tokens';
import { ChevronLeft, ChevronRight, Download, MessageCircle, Share, type PortalIcon } from '@/constants/icons';
import { CloseButton } from '@/components/ui/design-system/close-button';
import { AppToast } from '@/utils/toast';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Modal, Platform, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { FlatList, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';

import { knownAspect, rememberAspect } from './media-aspect';
import { useViewerMotion } from './use-viewer-motion';
import { VideoControls } from './video-controls';
import type { Clip } from './video-playback';
import { ImagePage, VideoPage } from './media-viewer-page';
import {
  clampIndex,
  formatCounter,
  getViewerActions,
  pageFromOffset,
  type MediaViewerBarAction,
  type MediaViewerItem,
} from './media-viewer-utils';
import type { Rect, Size } from './transition-geometry';
import { useMediaViewerActions } from './use-media-viewer-actions';
import { ViewerDetailsSheet } from './viewer-details';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { workTitle } from '@/features/generation/utils/result-labels';
import { workActions } from './work-actions';
import { ViewerOverflowMenu } from './viewer-overflow-menu';

export { toViewerItem, type MediaViewerItem } from './media-viewer-utils';
export type { Rect } from './transition-geometry';

/**
 * A 44-point target around a 20-point glyph leaves 12 points of slack. The
 * bar's edges subtract it so the painted glyph, not the invisible target, sits
 * on the gutter.
 */
const pageKey = (item: MediaViewerItem | undefined) => item?.assetId || item?.uri;
interface MediaViewerProps {
  items: MediaViewerItem[];
  /** Where the viewer opens; read when it becomes visible. */
  initialIndex: number;
  visible: boolean;
  onClose: () => void;
  /** Native presentation notifications, separate from the viewer's own transition. */
  onShow?: () => void;
  onDismiss?: () => void;
  onIndexChange?: (index: number) => void;
  /** With both set, images can become the workflow's thumbnail. */
  workflowId?: string;
  serverId?: string;
  /**
   * Where an item's grid tile is on screen, in window coordinates, or nothing
   * when it is not visible (see `useMediaTileRects`). With it the viewer grows
   * out of the tapped tile and shrinks back into the current item's tile;
   * without it, or for a tile out of view, it fades and scales instead.
   */
  getOriginRect?: (item: MediaViewerItem) => Promise<Rect | undefined>;
  /** Results already shows the whole image, whereas a grid tile is cropped. */
  originFit?: 'contain' | 'cover';
  reuseOrigin?: ReuseSlot;
  /** Results and its toolbar share this presentation's UI timeline. */
  resultPresence?: SharedValue<number>;
  presented?: boolean;
  /** The current photo is now drawn by the viewer. Its origin may hide its own copy. */
  onImagePresented?: (item: MediaViewerItem) => void;
  /**
   * Deletes the item and drops it from `items`. The viewer asks for
   * confirmation first, then shows the next item, or closes when none remain.
   * Without it there is no Delete action.
   */
  onDelete?: (item: MediaViewerItem) => Promise<void> | void;
  /**
   * For media streamed from a server only to be looked at, such as a node's
   * input video: no Save, Share or Delete.
   */
  viewOnly?: boolean;
}

/** Full-screen image and video viewer shared by the Gallery, History and run results. */
export function MediaViewer({ visible, onClose, onShow, onDismiss, ...props }: MediaViewerProps) {
  const [parked, park] = useState<ViewerOrigin>();
  const [restored, restore] = useState<ViewerOrigin>();
  const requested = useRef<ViewerOrigin>(undefined);
  const release = useRef<(() => void) | undefined>(undefined);
  if (!visible && parked) park(undefined);
  if (!visible && restored) restore(undefined);
  const open = visible && !parked;
  const resume = useCallback((ready?: () => void) => {
    const origin = requested.current;
    if (!origin) {
      ready?.();
      return;
    }
    requested.current = undefined;
    release.current = ready;
    restore(origin);
    park(undefined);
  }, []);
  const { id, finish, show, dismiss } = useViewerSession(
    open,
    () => {
      if (requested.current) park(requested.current);
      else onClose();
    },
    onShow,
    () => {
      if (!requested.current) onDismiss?.();
    },
  );
  const unmask = useCallback(() => {
    release.current?.();
    release.current = undefined;
  }, []);
  useLayoutEffect(() => {
    if (!visible) {
      requested.current = undefined;
      unmask();
    }
    return unmask;
  }, [visible, unmask]);
  const edit = (origin: ViewerOrigin, next: () => void) => {
    if (requested.current) return;
    requested.current = origin;
    finish(() => {
      if (requested.current !== origin) return;
      const result: unknown = next();
      if (result === false) resume();
    });
  };
  const index = restored
    ? props.items.findIndex((item) => item.uri === restored.uri && item.assetId === restored.id)
    : -1;
  const closeRef = useRef<() => void>(undefined);
  const requestClose = useCallback(() => (closeRef.current ? closeRef.current() : onClose()), [onClose]);
  return (
    <>
      {parked && visible && <ViewerReturn origin={parked} onReturn={resume} />}
      <Modal
        key={id}
        visible={open}
        onShow={show}
        onDismiss={dismiss}
        // Transparent so a swipe reveals the screen it will return to; the viewer
        // paints its own black backdrop and runs its own open and close transitions.
        transparent
        animationType="none"
        // Web already handles Escape on keydown, after inner sheets get first
        // refusal. RN Web's modal also sends keyup, which could pop a second layer.
        onRequestClose={Platform.OS === 'web' ? undefined : requestClose}
        statusBarTranslucent
        navigationBarTranslucent
        supportedOrientations={['portrait', 'landscape']}
      >
        <StatusBar style="light" />
        {open && (
          <ViewerBody
            {...props}
            onClose={finish}
            closeRef={closeRef}
            suspend={edit}
            resume={index >= 0 ? unmask : undefined}
            initialIndex={index >= 0 ? index : props.initialIndex}
          />
        )}
      </Modal>
    </>
  );
}

const BAR_META: Record<MediaViewerBarAction, { icon: PortalIcon; label: string }> = {
  save: { icon: Download, label: Platform.OS === 'web' ? 'Download' : 'Save to Photos' },
  share: { icon: Share, label: 'Share' },
};
type ViewerContentProps = Omit<MediaViewerProps, 'visible' | 'onShow' | 'onDismiss' | 'onClose'> & {
  onClose: (next?: () => void) => void;
  /** Receives the animated close, for the presentation's own back handling. */
  closeRef: RefObject<(() => void) | undefined>;
  resume?: () => void;
  suspend?: (origin: ViewerOrigin, next: () => void) => void;
};

function ViewerBody(props: ViewerContentProps) {
  const mode = useDesign().paper === designColors.light.paper ? 'light' : 'dark';
  return (
    // A modal is its own native root; gestures, safe-area insets and the
    // delete confirmation's sheet stack must be re-rooted inside it.
    <GestureHandlerRootView style={styles.fill}>
      <SafeAreaProvider style={styles.fill}>
        {/* Keep the portal host in the app theme. Only the controls drawn on
            the black stage are always dark. A sheet created inside a scope
            inherits the host context after being moved into its portal. */}
        <BottomSheetModalProvider>
          <GlassScope mode="dark">
            <ViewerContent {...props} appMode={mode} />
          </GlassScope>
        </BottomSheetModalProvider>
        <AppToast />
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function ViewerContent({
  items,
  initialIndex,
  onClose,
  onIndexChange,
  workflowId,
  serverId,
  getOriginRect,
  originFit,
  reuseOrigin,
  resultPresence,
  presented,
  appMode,
  onImagePresented,
  onDelete,
  viewOnly,
  closeRef,
  suspend,
  resume,
}: ViewerContentProps & { appMode: DesignMode }) {
  const c = useDesign();
  const insets = useSafeAreaInsets();
  const rootRef = useRef<View>(null);
  const listRef = useRef<FlatList<MediaViewerItem>>(null);
  const [size, setSize] = useState<Size>();
  const [page, setPage] = useState(() => {
    const index = clampIndex(initialIndex, items.length);
    return { index, key: pageKey(items[index]), revision: 0 };
  });
  // Keep the same work when other outputs arrive or disappear. If that work
  // was deleted, keep its slot (or the previous slot at the end).
  const sameSlot = pageKey(items[page.index]) === page.key;
  const moved = sameSlot ? page.index : items.findIndex((item) => pageKey(item) === page.key);
  const index = clampIndex(moved < 0 ? page.index : moved, items.length);
  const landed = items[index];
  if (index !== page.index || pageKey(landed) !== page.key) {
    setPage({ index, key: pageKey(landed), revision: page.revision + 1 });
  }
  // While two pages share the screen, the counter and all file actions refer
  // to the larger one. Keep the player and return frame on the settled page:
  // crossing the midpoint and coming back must not restart or reload either.
  const width = size?.width ?? 0;
  const [swipe, setSwipe] = useState<{ index: number; key?: string; width: number; from: typeof page }>();
  const moving = !!swipe && swipe.from === page && swipe.width === width && pageKey(items[swipe.index]) === swipe.key;
  if (swipe && !moving) setSwipe(undefined);
  const front = moving ? swipe.index : index;
  const current = items[front];
  const [zoomedUri, setZoomedUri] = useState<string>();
  const zoomed = !!zoomedUri && landed?.uri === zoomedUri;
  const [hidden, setHidden] = useState(false);
  const [decoded, setDecoded] = useState<{ uri: string; assetId?: string; aspect: number }>();
  const aspect =
    landed?.kind === 'image'
      ? decoded && decoded.uri === landed.uri && decoded.assetId === landed.assetId
        ? decoded.aspect
        : knownAspect(landed.uri, landed.assetId)
      : undefined;
  const layout = useMemo(
    () => viewerLayout(size ?? { width: 390, height: 844 }, insets, aspect),
    [size, insets, aspect],
  );
  const onAspect = useCallback((uri: string, assetId: string | undefined, value: number) => {
    setDecoded((old) =>
      old?.uri === uri && old.assetId === assetId && old.aspect === value ? old : { uri, assetId, aspect: value },
    );
  }, []);
  const toggle = useCallback(() => setHidden((prev) => !prev), []);
  const [tool, setTool] = useState<ViewerTool>();
  const [peeking, setPeeking] = useState<MediaViewerItem>();
  const liveTool = useRef<ViewerTool>(undefined);
  const toolBack = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(
    () => () => {
      liveTool.current = undefined;
    },
    [],
  );
  const [pendingDelete, setPendingDelete] = useState<MediaViewerItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();
  const actions = useMediaViewerActions({ workflowId, serverId, current: viewOnly ? undefined : current, items });
  const [actionsOpen, setActionsOpen] = useState(false);
  const saved = !!current?.assetId && current.assetId === actions.source?.asset.id;
  const [reuseSize, setReuseSize] = useState<Size>();
  const group = actions.comparison;
  const pair = group && comparisonPair(group.frames, group.index);
  const [comparing, setComparing] = useState<ReturnType<typeof comparisonPair>>();
  const [detailsId, setDetailsId] = useState<string>();
  const detailsOpen = !!detailsId && detailsId === actions.source?.asset.id;
  if (detailsId && !detailsOpen) setDetailsId(undefined);
  const afterClose = useRef<(() => void) | undefined>(undefined);
  const finish = useCallback(() => {
    const next = afterClose.current;
    afterClose.current = undefined;
    onClose(next);
  }, [onClose]);

  const deleteLock = useRef(false);
  const blocked = !!pendingDelete || detailsOpen || !!tool || !!comparing;
  const {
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
    progress,
  } = useViewerMotion({
    current: landed,
    size,
    rootRef,
    area: layout.area,
    getOriginRect,
    originFit,
    resume,
    resultPresence,
    // Opening a result with a reuse button requires its actual layout.
    // No asynchronous measureInWindow from either button can arrive mid-flight.
    presented: presented && (!saved || !reuseOrigin || layout.compact || !!reuseSize),
    onImagePresented,
    onClose: finish,
    zoomed,
    blocked: blocked || moving,
  });
  // A presented transparent modal can already intercept a tap while its
  // photo is decoding. Do not activate artwork controls through that gap.
  const scrollPhase = useRef<'rest' | 'drag' | 'release'>('rest');
  const landing = useRef<number | undefined>(undefined);
  // After the midpoint a fresh press belongs to the visible file, provided
  // the OS has committed to that page. A press that began on the other page
  // cannot transfer. Web has no targetContentOffset and waits for alignment.
  const readyForActions = () =>
    !closing &&
    !blocked &&
    !hidden &&
    (scrollPhase.current === 'rest' || (scrollPhase.current === 'release' && landing.current === front)) &&
    progress.get() >= 0.87;
  const stabilise = () => {
    if (!readyForActions()) return false;
    if (moving) {
      scrollPhase.current = 'rest';
      selectPage(front, false);
      listRef.current?.scrollToOffset({ offset: front * width, animated: false });
    }
    return true;
  };
  const openTool = (kind: ViewerTool['kind']) => {
    const asset = actions.source?.asset;
    if (!asset || asset.id !== current?.assetId || liveTool.current || actions.busy || !stabilise()) return;
    const next = { asset, kind, source: actions.source };
    liveTool.current = next;
    setTool(next);
  };
  const relay = usePrintRelay();
  const leaveTool = (next?: () => void, enterEditor?: boolean) => {
    if (!tool || liveTool.current !== tool) return;
    if (
      next &&
      enterEditor &&
      relay &&
      size &&
      aspect &&
      !zoomed &&
      !moving &&
      current?.kind === 'image' &&
      current.assetId === tool.asset.id &&
      current.uri === tool.asset.path
    ) {
      // Keep the modal visible until the decoded overlay is in place.
      // Returning to the grid first would leave the print in two positions.
      relay.enter(
        { place: 'result', id: tool.asset.id, uri: current.uri },
        () => {
          if (liveTool.current !== tool) {
            relay.stop();
            return;
          }
          liveTool.current = undefined;
          setTool(undefined);
          if (suspend) suspend({ id: tool.asset.id, uri: tool.asset.path, aspect }, next);
          else onClose(next);
        },
        viewerImageRect(aspect, size, layout.area),
      );
      return;
    }
    liveTool.current = undefined;
    setTool(undefined);
    if (next) {
      afterClose.current = next;
      close();
    }
  };
  const closeAfterSwipe = useRef(false);
  useLayoutEffect(() => {
    if (!moving && closeAfterSwipe.current) {
      closeAfterSwipe.current = false;
      close();
    }
  }, [moving, close]);
  const requestBack = useCallback(() => {
    if (moving) {
      closeAfterSwipe.current = true;
      return;
    }
    if (comparing) {
      setComparing(undefined);
      return;
    }
    if (tool) {
      toolBack.current?.();
      return;
    }
    if (detailsOpen) {
      setDetailsId(undefined);
      return;
    }
    if (pendingDelete) {
      if (!deleteLock.current) setPendingDelete(null);
      return;
    }
    close();
  }, [pendingDelete, detailsOpen, close, tool, comparing, moving]);

  useLayoutEffect(() => {
    onIndexChange?.(index);
  }, [index, onIndexChange]);

  const indexRef = useRef(index);
  useLayoutEffect(() => {
    indexRef.current = index;
  }, [index]);
  // Only a resize or a structural move of the current page needs a correction.
  // Other jobs can recreate the entire items array while the user is swiping.
  const hasItems = items.length > 0;
  useLayoutEffect(() => {
    scrollPhase.current = 'rest';
    if (width > 0 && hasItems) listRef.current?.scrollToOffset({ offset: indexRef.current * width, animated: false });
  }, [width, hasItems, page.revision]);

  const selectPage = useCallback(
    (next: number, scroll: boolean) => {
      if (zoomed || closing || !items[next]) return;
      setSwipe(undefined);
      if (next === indexRef.current) return;
      indexRef.current = next;
      setZoomedUri(undefined);
      setPage((previous) => ({ ...previous, index: next, key: pageKey(items[next]) }));
      if (scroll) listRef.current?.scrollToOffset({ offset: next * width, animated: false });
    },
    [closing, items, width, zoomed],
  );
  const goTo = useCallback(
    (next: number, scroll: boolean) => {
      if (!blocked) selectPage(next, scroll);
    },
    [blocked, selectPage],
  );

  const updateIndex = (event: NativeSyntheticEvent<NativeScrollEvent>, ended = false) => {
    const { contentOffset, layoutMeasurement } = event.nativeEvent;
    if (!width || !Number.isFinite(contentOffset.x) || zoomed || closing || blocked) return;
    if (layoutMeasurement?.width && Math.abs(layoutMeasurement.width - width) > 1) return;
    const next = pageFromOffset(contentOffset.x, width, items.length);
    // An interrupted scroll may return to rest with no momentum. Web also
    // only sends scroll events. Ignore edge bounce and sub-pixel rounding.
    const x = Math.max(0, Math.min(contentOffset.x, (items.length - 1) * width));
    const aligned = Math.abs(x - next * width) <= 1;
    // A list opening at page N can report a layout offset of zero before
    // positioning itself. Only a real turn can change the settled page.
    if (!ended && aligned && scrollPhase.current === 'rest' && Platform.OS !== 'web') return;
    if (ended || (aligned && scrollPhase.current !== 'drag')) {
      scrollPhase.current = 'rest';
      selectPage(next, false);
      return;
    }
    if (scrollPhase.current === 'rest') scrollPhase.current = 'release';
    const key = pageKey(items[next]);
    setSwipe((prev) =>
      prev?.index === next && prev.from === page && prev.width === width && prev.key === key
        ? prev
        : { index: next, key, width, from: page },
    );
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === 'Escape') {
        if (!event.repeat) requestBack();
      } else if (event.key === 'ArrowRight') goTo(indexRef.current + 1, true);
      else if (event.key === 'ArrowLeft') goTo(indexRef.current - 1, true);
      else return;
      event.preventDefault();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [goTo, requestBack]);

  useLayoutEffect(() => {
    closeRef.current = requestBack;
    return () => {
      closeRef.current = undefined;
    };
  }, [requestBack, closeRef]);

  useEffect(() => {
    if (items.length === 0) close();
  }, [items.length, close]);

  const [player, bindPlayer] = useState<Clip>();
  const publish = useCallback((clip: Clip) => {
    bindPlayer(clip);
    return () => bindPlayer((old) => (old === clip ? undefined : old));
  }, []);
  const [autoPlay, setAutoPlay] = useState(() => pageKey(items[initialIndex]));
  if (autoPlay && autoPlay !== pageKey(landed)) setAutoPlay(undefined);
  const controlsBottom = insets.bottom + t.height.action + t.layout.field;
  const renderItem = useCallback(
    ({ item, index: itemIndex }: { item: MediaViewerItem; index: number }) => {
      if (!size) return null;
      return item.kind === 'video' ? (
        <VideoPage
          id={pageKey(item)!}
          attach={publish}
          uri={item.uri}
          width={size.width}
          height={size.height}
          active={itemIndex === index && !closing}
          insetTop={layout.top}
          insetBottom={controlsBottom + t.height.touch}
          insetSide={layout.side}
        />
      ) : (
        <ImagePage
          uri={item.uri}
          assetId={item.assetId}
          width={size.width}
          height={size.height}
          active={itemIndex === index}
          area={layout.area}
          onTap={toggle}
          onAspect={onAspect}
          onZoomChange={setZoomedUri}
          onDisplay={onPageDisplay}
          onError={onPageError}
        />
      );
    },
    [size, index, closing, layout, toggle, onAspect, onPageDisplay, onPageError, publish, controlsBottom],
  );

  const counter = formatCounter(front, items.length);
  const available = getViewerActions({
    canShare: actions.canShare,
    canSetThumbnail: actions.canSetThumbnail,
    canShowDetails: !!actions.source,
    canDelete: !!onDelete,
    kind: current?.kind,
    viewOnly,
  });
  const metadata = actions.source?.asset.metadata;
  const title = workTitle(metadata) || (current?.kind === 'video' ? 'Video' : 'Image');
  const reusable = !!actions.source?.canOpen && !!(metadata?.workflow || metadata?.workflowKey);
  const menuEntries = workActions(!viewOnly ? current : undefined, {
    saved,
    parameters: saved,
    share: available.bar.includes('share'),
    thumbnail: available.menu.includes('thumbnail'),
    compare: !!pair && !zoomed,
    remove: available.menu.includes('delete'),
  });
  const runAction = (action: MediaViewerBarAction) => {
    if (!current || actions.busy || !stabilise()) return;
    if (action === 'save') void actions.save(current);
    else if (saved) openTool('share');
    else void actions.share(current);
  };
  const subject = JSON.stringify([serverId, workflowId, current?.assetId, current?.uri]);
  const enabled = !!current && !viewOnly && !actions.busy && !blocked && !closing;
  const save = usePressTarget(subject, enabled ? () => runAction('save') : undefined, readyForActions);
  const share = usePressTarget(
    subject,
    enabled && actions.canShare ? () => runAction('share') : undefined,
    readyForActions,
  );
  const ask = usePressTarget(subject, enabled && saved ? () => openTool('assistant') : undefined, readyForActions);
  const reuse = usePressTarget(subject, enabled && saved ? () => openTool('parameters') : undefined, readyForActions);
  const confirmDelete = async () => {
    if (!pendingDelete || !onDelete || deleteLock.current) return;
    if (!items.some((item) => pageKey(item) === pageKey(pendingDelete) && item.uri === pendingDelete.uri)) {
      setPendingDelete(null);
      return;
    }
    deleteLock.current = true;
    setDeleting(true);
    try {
      await onDelete(pendingDelete);
      // The list is authoritative, including when other items arrived meanwhile.
      setPendingDelete(null);
    } catch {
      setDeleteError('It could not be deleted. Try again.');
    } finally {
      deleteLock.current = false;
      setDeleting(false);
    }
  };
  const noun = pendingDelete?.kind === 'video' ? 'video' : 'image';

  const controlsVisible = !(hidden && current?.kind === 'image');
  const { wings, compact, gutter, side } = layout;
  const inset = Math.max(0, gutter - t.print.taskGap);
  const color = c.media;
  const closeButton = <CloseButton bare={floatingSurfaces} testID="viewer-close" onPress={requestBack} />;
  const counterText = (counter || (!viewOnly && saved)) && (
    <Copy
      size="label"
      style={{ ...t.print.viewerType, fontVariant: ['tabular-nums'], fontFamily: t.font.medium }}
      numberOfLines={1}
      accessibilityLabel={counter ? `${front + 1} of ${items.length}` : title}
    >
      {counter ?? title}
    </Copy>
  );
  const barActions = (
    <>
      {available.bar.map((action) => (
        <Action
          key={action}
          kind="text"
          icon={BAR_META[action].icon}
          iconSize={t.icon.large}
          label={BAR_META[action].label}
          loading={actions.busy === action}
          disabled={actions.busy !== null && actions.busy !== action}
          testID={`viewer-${action}`}
          {...(action === 'save' ? save : share)}
        />
      ))}
      {saved && (
        <Action
          kind="text"
          testID="viewer-ask"
          icon={MessageCircle}
          iconSize={t.icon.large}
          label="Ask assistant"
          disabled={!!actions.busy}
          {...ask}
        />
      )}
    </>
  );
  const menu = menuEntries.length > 0 && (
    <ViewerOverflowMenu
      key={subject}
      subject={subject}
      title={title}
      ready={readyForActions}
      mode={appMode}
      onShowing={setActionsOpen}
      entries={menuEntries}
      disabled={!!actions.busy}
      onSelect={(key) => {
        if (!current || actions.busy || !stabilise()) return;
        if (key === 'assistant' || key === 'parameters') return openTool(key);
        if (key === 'save' || key === 'share') return runAction(key);
        if (key === 'compare') setComparing(pair);
        else if (key === 'thumbnail') void actions.setThumbnail(current);
        else if (key === 'details') setDetailsId(actions.source?.asset.id);
        else if (key === 'delete') {
          setDeleteError(undefined);
          setPendingDelete(current);
        }
      }}
    />
  );

  return (
    <View
      ref={rootRef}
      testID="viewer-stage"
      // Measured in the window to place the tile it opens from and closes into.
      collapsable={false}
      style={styles.fill}
      onLayout={(event) => {
        const { width: w, height: h } = event.nativeEvent.layout;
        if (w <= 0 || h <= 0) return;
        if (moving && w !== width) selectPage(front, false);
        setSize((prev) => (prev?.width === w && prev?.height === h ? prev : { width: w, height: h }));
      }}
    >
      <View
        style={styles.fill}
        accessibilityElementsHidden={blocked}
        importantForAccessibility={blocked ? 'no-hide-descendants' : 'auto'}
        pointerEvents={blocked ? 'none' : 'auto'}
      >
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: c.media }, backdropStyle]} />

        {size && (
          <GestureDetector gesture={dismissGesture}>
            <Animated.View testID="viewer-media" style={[styles.fill, mediaStyle]}>
              <FlatList
                ref={listRef}
                data={items}
                horizontal
                pagingEnabled
                scrollEnabled={!zoomed && !closing && !blocked}
                showsHorizontalScrollIndicator={false}
                keyExtractor={keyExtractor}
                initialScrollIndex={index}
                getItemLayout={(_, itemIndex) => ({
                  length: size.width,
                  offset: size.width * itemIndex,
                  index: itemIndex,
                })}
                onScrollBeginDrag={() => {
                  landing.current = undefined;
                  scrollPhase.current = 'drag';
                }}
                onScrollEndDrag={(event) => {
                  const x = event.nativeEvent.targetContentOffset?.x;
                  landing.current = typeof x === 'number' ? pageFromOffset(x, width, items.length) : undefined;
                  scrollPhase.current = 'release';
                  updateIndex(event);
                }}
                onMomentumScrollEnd={(event) => updateIndex(event, true)}
                onScroll={updateIndex}
                scrollEventThrottle={16}
                extraData={renderItem}
                // A gallery can hold hundreds of items; keep only the neighbours alive.
                initialNumToRender={1}
                maxToRenderPerBatch={2}
                windowSize={3}
                renderItem={renderItem}
              />
            </Animated.View>
          </GestureDetector>
        )}

        {flightUri && size && (
          <Animated.View testID="viewer-flight" pointerEvents="none" style={[styles.flight, flightStyle]}>
            <FlightImage
              key={pageKey(landed)}
              uri={flightUri}
              assetId={landed?.assetId}
              onDisplay={onFlightDisplay}
              onLoad={onFlightLoad}
            />
          </Animated.View>
        )}

        <View
          testID="viewer-controls"
          style={[StyleSheet.absoluteFill, { opacity: controlsVisible ? 1 : 0 }]}
          pointerEvents={controlsVisible && !closing ? 'box-none' : 'none'}
          accessibilityElementsHidden={!controlsVisible || moving}
          importantForAccessibility={controlsVisible && !moving ? 'auto' : 'no-hide-descendants'}
        >
          <Animated.View
            testID="viewer-top"
            style={[
              styles.bar,
              {
                top: insets.top + t.layout.label,
                left: side + Math.max(t.layout.label, gutter - t.print.rowTiny),
                right: side + Math.max(t.layout.label, gutter - t.print.rowTiny),
              },
              chromeStyle,
            ]}
            pointerEvents="box-none"
          >
            <View style={[styles.closeCircle, { backgroundColor: color }]}>{closeButton}</View>
            <View
              style={[styles.counter, wings && { position: 'absolute', top: t.height.touch + t.layout.label, left: 0 }]}
            >
              {counterText && (
                <View
                  style={[styles.counterSurface, { backgroundColor: c.media }]}
                  accessible
                  accessibilityRole={counter ? 'adjustable' : 'text'}
                  accessibilityLabel={counter ? 'Media position' : title}
                  accessibilityValue={
                    counter
                      ? {
                          now: front + 1,
                          min: 1,
                          max: items.length,
                          text: `${front + 1} of ${items.length}`,
                        }
                      : undefined
                  }
                  accessibilityActions={[
                    { name: 'increment', label: 'Next item' },
                    { name: 'decrement', label: 'Previous item' },
                  ]}
                  onAccessibilityAction={({ nativeEvent }) => {
                    if (nativeEvent.actionName === 'increment') goTo(front + 1, true);
                    if (nativeEvent.actionName === 'decrement') goTo(front - 1, true);
                  }}
                >
                  {counterText}
                </View>
              )}
            </View>
            <View style={[styles.closeCircle, { backgroundColor: color }]}>{menu}</View>
          </Animated.View>
          {player && player.id === pageKey(landed) && player.uri === landed?.uri && (
            <Animated.View
              style={[
                {
                  position: 'absolute',
                  left: side + gutter,
                  right: side + gutter,
                  bottom: controlsBottom,
                  display: moving ? 'none' : 'flex',
                },
                chromeStyle,
              ]}
              pointerEvents={moving ? 'none' : 'auto'}
            >
              <VideoControls
                key={player.id}
                clip={player}
                enabled={!blocked && !actionsOpen && !closing}
                autoPlay={autoPlay === player.id}
              />
            </Animated.View>
          )}
          <View
            testID="viewer-footer"
            style={[
              styles.bar,
              {
                bottom: insets.bottom + t.layout.related,
                left: side + inset,
                right: side + gutter,
                alignItems: wings ? 'flex-end' : 'center',
              },
            ]}
            pointerEvents="box-none"
          >
            <Animated.View
              style={[
                styles.actionCapsule,
                {
                  backgroundColor: color,
                  flexDirection: wings && compact ? 'column' : 'row',
                  gap:
                    (wings && compact) || !size || size.width <= 360
                      ? t.layout.joined
                      : t.layout.label + t.layout.joined,
                },
                chromeStyle,
              ]}
            >
              {barActions}
            </Animated.View>
            {saved && (!resultPresence || size) && (
              <ViewerReuse
                mode={appMode}
                paired={!!resultPresence}
                target={reuseSize}
                onTargetLayout={
                  reuseOrigin
                    ? (next) =>
                        setReuseSize((old) => (old?.width === next.width && old.height === next.height ? old : next))
                    : undefined
                }
                right={side + gutter}
                bottom={insets.bottom + t.layout.related}
                origin={reuseOrigin}
                progress={progress}
                compact={compact}
                narrow={!size || size.width - side * 2 <= 360}
                disabled={!!actions.busy}
                parametersOnly={!reusable}
                {...reuse}
              />
            )}
          </View>
          {Platform.OS === 'web' && items.length > 1 && !zoomed && !blocked && (
            <View pointerEvents="box-none" style={styles.arrows}>
              <View style={[styles.closeCircle, { backgroundColor: c.overlay }]}>
                <Action
                  kind="text"
                  icon={ChevronLeft}
                  label="Previous item"
                  disabled={!front}
                  onPress={() => goTo(front - 1, true)}
                />
              </View>
              <View style={[styles.closeCircle, { backgroundColor: c.overlay }]}>
                <Action
                  kind="text"
                  icon={ChevronRight}
                  label="Next item"
                  disabled={front + 1 === items.length}
                  onPress={() => goTo(front + 1, true)}
                />
              </View>
            </View>
          )}
        </View>
      </View>
      {comparing && (
        <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
          <GlassScope mode={appMode}>
            <StatusBar style={appMode === 'dark' ? 'light' : 'dark'} />
            <Comparison
              pair={comparing}
              renderInspection={(item, close) => (
                <MediaViewer viewOnly items={[item]} visible initialIndex={0} onClose={close} />
              )}
              frames={group?.frames ?? []}
              labels={group?.labels ?? []}
              onClose={() => setComparing(undefined)}
              onSelect={(position) => {
                const choice = group?.frames[position];
                if (choice) selectPage(items.indexOf(choice), true);
              }}
            />
          </GlassScope>
        </View>
      )}
      {peeking && (
        <MediaViewer viewOnly items={[peeking]} visible initialIndex={0} onClose={() => setPeeking(undefined)} />
      )}
      {tool && (
        <ViewerToolLayer
          tool={tool}
          mode={appMode}
          onPreview={() => setPeeking(current)}
          onAsk={() => {
            if (liveTool.current !== tool || current?.assetId !== tool.asset.id) return;
            const next: ViewerTool = { asset: tool.asset, kind: 'assistant' };
            liveTool.current = next;
            setTool(next);
          }}
          onClose={() => leaveTool()}
          onLeave={leaveTool}
          backRef={toolBack}
        />
      )}
      {actions.source && (
        <ViewerDetailsSheet
          key={actions.source.asset.id}
          source={actions.source}
          open={detailsOpen}
          mode={appMode}
          onPreview={() => setPeeking(current)}
          onParameters={() => openTool('parameters')}
          onClose={() => setDetailsId(undefined)}
          onOpenWorkflow={() => {
            afterClose.current = actions.openWorkflow;
            close();
          }}
        />
      )}
      <ConfirmDialog
        isOpen={pendingDelete !== null}
        destructive
        loading={deleting}
        error={deleteError}
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
        title={`Delete this ${noun}?`}
        description={`The ${noun} is removed from Comfy Portal. This cannot be undone.`}
        confirmText={`Delete ${noun}`}
      />
    </View>
  );
}

/**
 * The stand-in that flies between a tile and the screen. `cover` crops it like
 * the tile at the start and, once its frame has the media's own shape, shows
 * the whole image exactly as the page does.
 */
const FlightImage = memo(function FlightImage({
  uri,
  assetId,
  onDisplay,
  onLoad,
}: {
  uri: string;
  assetId?: string;
  onDisplay: (uri: string, assetId?: string) => void;
  onLoad: (uri: string, aspect: number, assetId?: string) => void;
}) {
  return (
    <Image
      source={{ uri }}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      cachePolicy="memory-disk"
      recyclingKey={uri}
      accessibilityIgnoresInvertColors
      onDisplay={() => onDisplay(uri, assetId)}
      onLoad={(event) => {
        const { width, height } = event.source;
        rememberAspect(uri, width, height, assetId);
        if (width > 0 && height > 0) onLoad(uri, width / height, assetId);
      }}
    />
  );
});

const keyExtractor = (item: MediaViewerItem, index: number) => item.assetId || `${item.uri}-${index}`;

const styles = StyleSheet.create({
  fill: { flex: 1 },
  flight: { position: 'absolute', overflow: 'hidden' },
  bar: {
    position: 'absolute',
    justifyContent: 'space-between',
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.layout.related,
  },
  counter: { flex: 1, minWidth: 0, alignItems: 'center' },
  counterSurface: { paddingHorizontal: t.layout.label, borderRadius: t.radius.small },
  arrows: {
    position: 'absolute',
    top: '50%',
    left: t.layout.gutter,
    right: t.layout.gutter,
    flexDirection: 'row',
    justifyContent: 'space-between',
    transform: [{ translateY: -t.height.touch / 2 }],
  },
  closeCircle: { width: t.height.touch, borderRadius: t.height.touch / 2 },
  actionCapsule: {
    gap: t.layout.related,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: t.height.touch / 2,
  },
});
