import { ExposureMask } from '../exposure-mask';
import { usePrintSlot } from '@/features/workflow/components/print-relay';
import type { ReuseSlot } from '@/features/gallery/components/media-viewer/viewer-reuse';
import { Notice } from '@/components/ui/design-system/notice';
import { usePlate } from '../run-stage';
import { useRunLayout } from '../run-layout';
import { ResultReveal } from '@/components/ui/design-system/interaction-motion';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { MediaViewer, type MediaViewerItem } from '@/features/gallery/components/media-viewer';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { useGenerationActions, useGenerationStatus } from '@/features/generation/context/generation-context';
import { useLostRun } from '@/features/generation/stores/lost-runs-store';
import { resultLabels } from '@/features/generation/utils/result-labels';
import {
  filterSavedResults,
  followPage,
  movePage,
  resultPages,
  type PagerPosition,
} from '@/features/generation/utils/run-results';
import { deleteGeneratedMedia } from '@/services/image-storage';
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform, View, ScrollView } from 'react-native';
import Animated, { makeMutable, type SharedValue } from 'react-native-reanimated';
import { ResultCaption } from './result-caption';
import { ResultFrame, useResultOrigin } from './result-frame';
import { LostRunNotice, PendingResultPage } from './result-overlays';
import { ResultPager } from './result-pager';
import { ResultPlaceholder, WaitingJob } from './result-placeholder';

interface PreviewProps {
  workflowId?: string;
  serverId?: string;
  visible?: boolean;
  onReuseSettings?: (assetId: string) => void;
  onEditWorkflow?: () => void;
  onViewerChange?: (progress?: SharedValue<number>) => void;
  onSelectionChange?: (assetId: string | undefined) => void;
  onFirstDisplay?: (resultsKey: string) => void;
  engageResults?: (callback?: () => void) => void;
  reuseOrigin?: ReuseSlot;
}

interface Viewing {
  session: number;
  dismissing?: boolean;
  resultsKey: string;
  first: number;
  items: MediaViewerItem[];
  /** Private to this opening. An old display, animation or dismissal cannot
   * move the next viewer, even if it is for the same file. */
  presence: SharedValue<number>;
  presented?: boolean;
}

/** Keep a page number when returning to edits without keeping images or video players alive offscreen. */
export const MediaPreview = memo(function MediaPreview({ visible = true, ...props }: PreviewProps) {
  const { resultsKey, generatedMedia, pendingResults } = useGenerationStatus();
  // A native display event may arrive after a route change. Keep the receipt
  // outside the unmounted pager, so returning to the same run cannot replay it.
  const first = useRef<string | undefined>(undefined);
  const [position, setPosition] = useState<PagerPosition>({ resultsKey, index: 0 });
  const followed = followPage(position, resultsKey, generatedMedia.length + pendingResults);
  if (followed !== position) setPosition(followed);
  const select = useCallback(
    (index: number) => {
      if (!Number.isInteger(index) || index < 0 || index >= generatedMedia.length + pendingResults) return;
      // A sheet dismissal or a viewer callback can arrive after a newer job has taken over.
      setPosition((current) => (current.resultsKey === resultsKey ? movePage(current, resultsKey, index) : current));
    },
    [resultsKey, generatedMedia.length, pendingResults],
  );
  const { onFirstDisplay, onSelectionChange } = props;
  const reportDisplay = useCallback(
    (key: string) => {
      if (first.current === key) return;
      first.current = key;
      onFirstDisplay?.(key);
    },
    [onFirstDisplay],
  );
  useLayoutEffect(() => {
    if (!visible || !generatedMedia.length) onSelectionChange?.(undefined);
  }, [visible, generatedMedia.length, onSelectionChange]);
  return visible ? (
    <Results {...props} onFirstDisplay={reportDisplay} index={followed.index} onSelect={select} />
  ) : null;
});

function Results({
  serverId,
  workflowId,
  onReuseSettings,
  onEditWorkflow,
  onSelectionChange,
  onViewerChange,
  onFirstDisplay,
  engageResults,
  reuseOrigin,
  index,
  onSelect,
}: PreviewProps & { index: number; onSelect: (index: number) => void }) {
  const { status, generatedMedia, pendingResults, resultsKey, assetIds } = useGenerationStatus();
  const { setGeneratedMedia } = useGenerationActions();
  const reduced = useMotionReduced();
  const lost = useLostRun(serverId, workflowId);
  const [host, setHost] = useState<Viewing>();
  const { gutter, sideways, maxWidth, marginTop } = useRunLayout();
  const [turn, setTurn] = useState<{
    key: string;
    from: number;
    to: number;
    automatic: boolean;
    item?: MediaViewerItem;
  }>();
  const [preview, setPreview] = useState<{ key: string; from: number; index: number; item?: MediaViewerItem }>();
  const nextSession = useRef(0);
  const shownSession = useRef<number>(undefined);
  const viewing = host?.dismissing ? undefined : host;
  const assets = useMediaStore((state) => state.assets);
  const pages = useMemo(() => resultPages(generatedMedia, pendingResults), [generatedMedia, pendingResults]);
  const labels = useMemo(
    () => resultLabels(pages, assets, { serverId, workflowId, resultsKey, assetIds }),
    [pages, assets, serverId, workflowId, resultsKey, assetIds],
  );
  // An ambiguous slot is visible as a notice, but must never become a viewer
  // action target. Keep viewer indexes separate from result page indexes.
  const frames = useMemo(
    () =>
      generatedMedia.map((uri, i): MediaViewerItem | undefined => {
        const label = labels[i];
        if (label.unavailable) return;
        return { uri, kind: label.kind === 'video' ? 'video' : 'image', assetId: label.assetId };
      }),
    [generatedMedia, labels],
  );
  const items = useMemo(() => frames.filter((item) => item !== undefined), [frames]);
  // The requested page, larger visible print, and last settled page can
  // all differ. The caption and every action follow the visible print.
  // Do not echo an in-between position back as a new scroll command.
  // A pending slot can fill during a drag. Once it has a file, the exact
  // record must still occupy that slot, including at a shared URL.
  const inPlace = (i: number, frame?: MediaViewerItem) =>
    i < pages.length && (!frame || (frames[i]?.assetId === frame.assetId && frames[i]?.uri === frame.uri));
  const previewing =
    preview && !host && preview.key === resultsKey && preview.from === index && inPlace(preview.index, preview.item);
  if (preview && !previewing) setPreview(undefined);
  const front = previewing ? preview.index : index;
  const turning =
    turn && !host && turn.key === resultsKey && turn.from === index && inPlace(turn.to, turn.item) ? turn : undefined;
  if (turn && !turning) setTurn(undefined);
  useLayoutEffect(() => {
    if (reduced && turning) onSelect(turning.to);
  }, [reduced, turning, onSelect]);
  const choosePage = (next: number, automatic = false) => {
    if (!pages[next]) return;
    if (!reduced && !host && next !== index) {
      setTurn({ key: resultsKey, from: index, to: next, automatic, item: frames[next] });
    } else {
      setTurn(undefined);
      if (reduced) setPreview(undefined);
      onSelect(next);
    }
  };
  const selectViewerPage = useCallback(
    (i: number) => {
      if (items[i]) onSelect(frames.indexOf(items[i]));
    },
    [items, frames, onSelect],
  );
  const chosen = frames[index];
  const { viewport, getOriginRect } = useResultOrigin(resultsKey, chosen);
  const plate = usePlate(
    'results',
    viewport,
    chosen?.assetId ?? chosen?.uri,
    chosen?.kind === 'image' ? chosen.uri : undefined,
    chosen?.kind === 'image',
  );
  const travel = usePrintSlot(
    'result',
    chosen?.assetId,
    chosen?.kind === 'image' ? chosen.uri : undefined,
    viewport,
    t.print.radius,
    { frame: async () => (chosen ? getOriginRect(chosen) : undefined) },
  );
  // iOS can keep the last modal frame above Results until native dismissal.
  // Restore the image now, but leave its badge hidden until that frame is gone.
  // A viewer closed before onShow has no presented host to wait for.
  const session = host?.session;
  const close = useCallback(() => {
    const waitForDismiss = Platform.OS === 'ios' && shownSession.current === session;
    setHost((live) => {
      if (!live || live.session !== session || live.dismissing) return live;
      return waitForDismiss ? { ...live, dismissing: true } : undefined;
    });
  }, [session]);
  const deleteResult = useCallback(
    async ({ uri, assetId }: MediaViewerItem) => {
      const owner = viewing ? viewing.resultsKey : resultsKey;
      if (
        owner === undefined ||
        !(viewing?.items ?? items).some((item) => item.uri === uri && item.assetId === assetId)
      )
        return;
      if (assetId) await deleteGeneratedMedia([uri], [assetId]);
      else await deleteGeneratedMedia([uri]);
      // This may be the frozen viewer for a previous run. A later task can
      // legitimately own another file at exactly this URL.
      setGeneratedMedia((before) =>
        before.resultsKey !== owner
          ? before
          : filterSavedResults(before, (url, id) => url !== uri || (!!id && id !== assetId)),
      );
      setHost((before) =>
        before?.resultsKey !== owner
          ? before
          : { ...before, items: before.items.filter((item) => item.uri !== uri || item.assetId !== assetId) },
      );
    },
    [setGeneratedMedia, viewing, resultsKey, items],
  );
  const hasPages = !!pages.length;
  const selectedId = frames[front]?.assetId;
  useLayoutEffect(() => {
    if (generatedMedia.length) onSelectionChange?.(selectedId);
  }, [generatedMedia.length, selectedId, onSelectionChange]);
  const arrival = useRef({ key: resultsKey, touched: false, first: false, count: generatedMedia.length });
  const live = useRef({ resultsKey, frames, index, host });
  const interact = useCallback(() => {
    arrival.current.touched = true;
  }, []);
  useLayoutEffect(() => {
    if (!engageResults) return;
    engageResults(interact);
    return () => {
      engageResults();
    };
  }, [engageResults, interact]);
  useLayoutEffect(() => {
    live.current = { resultsKey, frames, index, host };
    if (arrival.current.key !== resultsKey)
      arrival.current = { key: resultsKey, touched: false, first: false, count: generatedMedia.length };
    return () => {
      live.current = { resultsKey: '', frames: [], index: 0, host: undefined };
    };
  });
  // The next page usually decodes before it becomes current. Match its
  // native receipt to this run and asset, even if a second run reuses the URI.
  const receipt = useMemo(() => ({ key: resultsKey, displayed: new Map<number, MediaViewerItem>() }), [resultsKey]);
  const { displayed } = receipt;
  const onDisplay = (i: number, frame: MediaViewerItem) => {
    const now = live.current,
      seen = arrival.current;
    if (
      resultsKey !== now.resultsKey ||
      now.host ||
      now.frames[i]?.assetId !== frame.assetId ||
      now.frames[i]?.uri !== frame.uri
    )
      return;
    displayed.set(i, frame);
    if (i === now.index) {
      plate.shown();
      travel.loaded();
    }
    if (i === 0 && now.index === 0 && !seen.first) {
      seen.first = true;
      onFirstDisplay?.(resultsKey);
    }
    // An untouched run can follow a newly decoded neighbour, never a spinner.
    if (
      !seen.touched &&
      seen.first &&
      i >= seen.count &&
      i === now.index + 1 &&
      frame.kind === 'image' &&
      now.frames[now.index]?.kind === 'image'
    ) {
      seen.count = i + 1;
      choosePage(i, true);
    }
  };
  const { loaded } = travel;
  const { shown } = plate;
  useLayoutEffect(() => {
    const saved = displayed.get(index);
    if (chosen && saved && saved.uri === chosen.uri && saved.assetId === chosen.assetId) {
      loaded();
      shown();
    }
  }, [displayed, index, chosen, loaded, shown]);
  const sideBySide = hasPages && sideways;
  const sameRun = viewing?.resultsKey === resultsKey;
  const transition = host?.resultsKey === resultsKey ? host.presence : undefined;
  useLayoutEffect(() => {
    if (!transition || !onViewerChange) return;
    onViewerChange(transition);
    return () => onViewerChange(undefined);
  }, [transition, onViewerChange]);
  // A viewer can open on the first file before the rest finish saving. Freeze its
  // last complete list at handoff, including any later additions and removals.
  if (
    viewing &&
    sameRun &&
    (viewing.items.length !== items.length ||
      viewing.items.some(
        (item, i) => item.uri !== items[i].uri || item.kind !== items[i].kind || item.assetId !== items[i].assetId,
      ))
  ) {
    setHost({ ...viewing, items });
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        style={{ flex: 1 }}
        automaticallyAdjustContentInsets={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: gutter,
          paddingTop: marginTop,
          paddingBottom: t.layout.related,
        }}
      >
        {hasPages && <WaitingJob />}
        {hasPages && lost && status === 'idle' && serverId && workflowId && (
          <LostRunNotice serverId={serverId} workflowId={workflowId} />
        )}
        <View
          style={{ flexGrow: 1, flexDirection: sideBySide ? 'row' : 'column', gap: sideBySide ? t.layout.inset : 0 }}
        >
          {/* Constrain the width first. Yoga derives height from the *uncapped*
              percentage if aspectRatio and maxWidth are on the same view. */}
          <View style={hasPages ? { width: sideBySide ? '41%' : '100%', maxWidth, alignSelf: 'center' } : { flex: 1 }}>
            <View
              ref={viewport}
              testID="run-results-viewport"
              collapsable={false}
              style={hasPages ? { width: '100%', aspectRatio: 4 / 5 } : { flex: 1 }}
            >
              {travel.register}
              <Animated.View
                style={[{ flex: 1, overflow: 'hidden', borderRadius: hasPages ? t.print.radius : 0 }, plate.style]}
              >
                <View style={{ flex: 1, opacity: travel.covered ? 0 : 1 }}>
                  <ExposureMask opening progress={plate.exposure}>
                    <ResultPager
                      resultsKey={resultsKey}
                      index={turning?.to ?? index}
                      automatic={turning?.automatic}
                      currentImage={chosen?.kind === 'image' ? chosen.uri : undefined}
                      nextImage={turning?.item?.kind === 'image' ? turning.item.uri : undefined}
                      onPreview={(page) =>
                        setPreview({ key: resultsKey, from: index, index: page, item: frames[page] })
                      }
                      onSelect={(page) => {
                        setPreview(undefined);
                        setTurn(undefined);
                        onSelect(page);
                      }}
                      onInteract={() => {
                        interact();
                        setTurn(undefined);
                      }}
                      snap={reduced || !!viewing}
                    >
                      {(hasPages ? pages : [null]).map((page, i) => (
                        <View
                          key={i}
                          collapsable={false}
                          style={{ width: '100%', height: '100%' }}
                          accessibilityElementsHidden={front !== i}
                          importantForAccessibility={front === i ? 'auto' : 'no-hide-descendants'}
                        >
                          <ResultReveal style={{ flex: 1 }} resultKey={frames[i]?.assetId ?? frames[i]?.uri ?? null}>
                            {!page ? (
                              <ResultPlaceholder serverId={serverId} workflowId={workflowId} />
                            ) : page.kind === 'pending' ? (
                              <PendingResultPage position={i + 1} total={pages.length} />
                            ) : !frames[i] ? (
                              <View style={{ flex: 1, justifyContent: 'center', padding: t.layout.gutter }}>
                                <Notice title="Choose this work again in History" />
                              </View>
                            ) : Math.abs(index - i) <= 1 || i === turning?.to || i === front ? (
                              <ResultFrame
                                key={frames[i].assetId ?? frames[i].uri}
                                item={frames[i]}
                                onDisplay={() => onDisplay(i, frames[i]!)}
                                onUnavailable={i === index ? plate.shown : undefined}
                                index={i}
                                label={labels[i]}
                                current={i === index}
                                viewer={sameRun && i === index ? transition : undefined}
                                onOpen={() => {
                                  if (viewing || !plate.ready()) return;
                                  interact();
                                  onSelect(i);
                                  const presence = makeMutable(0);
                                  setHost({
                                    presence,
                                    session: ++nextSession.current,
                                    first: items.indexOf(frames[i]!),
                                    items,
                                    resultsKey,
                                  });
                                }}
                              />
                            ) : null}
                          </ResultReveal>
                        </View>
                      ))}
                    </ResultPager>
                  </ExposureMask>
                </View>
              </Animated.View>
            </View>
          </View>
          {hasPages && (
            <ResultCaption
              key={resultsKey}
              labels={labels}
              frames={frames}
              onInteract={interact}
              onDelete={deleteResult}
              canUse={!turning || turning.to === front}
              sideBySide={sideBySide}
              onReuseSettings={onReuseSettings}
              onEditWorkflow={onEditWorkflow}
              viewer={transition}
              index={front}
              item={frames[front]}
              serverId={serverId}
              workflowId={workflowId}
              onSelect={(i) => {
                interact();
                choosePage(i);
              }}
            />
          )}
        </View>
      </ScrollView>
      {host && (
        <MediaViewer
          key={host.session}
          items={sameRun ? items : host.items}
          initialIndex={host.first}
          visible={!host.dismissing}
          onShow={() => {
            if (nextSession.current !== host.session) return;
            shownSession.current = host.session;
            setHost((live) =>
              live?.session === host.session && !live.dismissing && !live.presented
                ? { ...live, presented: true }
                : live,
            );
          }}
          onDismiss={() => {
            setHost((live) => (live?.session === host.session && live.dismissing ? undefined : live));
          }}
          onClose={close}
          onIndexChange={sameRun ? selectViewerPage : undefined}
          workflowId={workflowId}
          serverId={serverId}
          getOriginRect={sameRun ? getOriginRect : undefined}
          originFit="contain"
          reuseOrigin={sameRun ? reuseOrigin : undefined}
          resultPresence={host.presence}
          presented={host.presented === true}
          onDelete={deleteResult}
        />
      )}
    </View>
  );
}
