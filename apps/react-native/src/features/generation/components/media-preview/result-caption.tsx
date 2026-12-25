import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { workActions } from '@/features/gallery/components/media-viewer/work-actions';
import { ShareWork } from '@/features/gallery/components/media-viewer/share-work';
import { WorkPrint } from '@/features/gallery/components/media-viewer/work-print';
import { SearchableBottomSheet } from '@/components/common/selectors/bottom-sheet';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { usePrintTag, useRunRow } from '../run-stage';
import { useRunLayout } from '../run-layout';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronDown, Compare, Download, MessageCircle, PlayCircle, Share } from '@/constants/icons';
import { MediaViewer, type MediaViewerItem } from '@/features/gallery/components/media-viewer';
import { ViewerOverflowMenu } from '@/features/gallery/components/media-viewer/viewer-overflow-menu';
import { useMediaViewerActions } from '@/features/gallery/components/media-viewer/use-media-viewer-actions';
import { ViewerDetailsSheet } from '@/features/gallery/components/media-viewer/viewer-details';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import type { ResultLabel } from '@/features/generation/utils/result-labels';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, StyleSheet, View } from 'react-native';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { useResultVisibility } from './use-result-visibility';
import { ResultBadge } from './result-overlays';
import { ResultCompare, comparisonPair } from './result-compare';

const PROOF_WIDTH = t.height.touch;
const PROOF_HEIGHT = t.height.action;
const PROOF_STEP = PROOF_WIDTH + t.layout.label;

function Proof({ item, selected }: { item?: MediaViewerItem; selected: boolean }) {
  const { box: marker, style: markerStyle } = usePrintTag('proof', selected && item?.kind === 'image');
  const still = useVideoStill(item?.kind === 'video' ? item.uri : undefined);
  const uri = item?.kind === 'video' ? still : item?.uri;
  const c = useDesign();
  return (
    <Animated.View
      ref={marker}
      collapsable={false}
      pointerEvents="none"
      style={[styles.print, { backgroundColor: c.well }, markerStyle]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {!!uri && (
        <Image
          source={{ uri }}
          contentFit="cover"
          style={StyleSheet.absoluteFill}
          recyclingKey={item?.assetId ?? uri}
        />
      )}
      {item?.kind === 'video' && (
        <PlayCircle size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.onMedia} />
      )}
    </Animated.View>
  );
}

type Frames = readonly (MediaViewerItem | undefined)[];

function ResultStrip({
  labels,
  frames,
  index,
  onSelect,
}: {
  labels: ResultLabel[];
  frames: Frames;
  index: number;
  onSelect: (index: number) => void;
}) {
  const c = useDesign();
  const ref = useRef<FlatList<ResultLabel>>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    if (!width || labels.length * PROOF_STEP - t.layout.label <= width) return;
    ref.current?.scrollToOffset({
      animated: false,
      offset: Math.max(0, PROOF_STEP * index - (width - PROOF_WIDTH) / 2),
    });
  }, [index, labels.length, width]);
  return (
    <View
      style={{ width: labels.length * PROOF_STEP - t.layout.label, maxWidth: '40%' }}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
    >
      <FlatList
        ref={ref}
        data={labels}
        horizontal
        initialNumToRender={4}
        windowSize={3}
        showsHorizontalScrollIndicator={false}
        extraData={index}
        getItemLayout={(_, i) => ({ offset: i * PROOF_STEP, length: PROOF_STEP, index: i })}
        keyExtractor={(_, i) => frames[i]?.assetId ?? String(i)}
        renderItem={({ item: label, index: i }) => (
          <PressSurface
            accessibilityRole="button"
            testID={frames[i] ? `run-dot-${i}` : `run-pending-${i}`}
            accessibilityLabel={`Show ${label.spoken}`}
            accessibilityState={{ selected: i === index, disabled: !!label.unavailable }}
            disabled={!!label.unavailable}
            onPress={() => onSelect(i)}
            style={[
              styles.proof,
              {
                marginRight: i === labels.length - 1 ? 0 : t.layout.label,
                borderColor: i === index ? c.ink : 'transparent',
              },
            ]}
          >
            <Proof item={frames[i]} selected={i === index} />
          </PressSurface>
        )}
      />
    </View>
  );
}

interface CaptionProps {
  labels: ResultLabel[];
  frames: Frames;
  index: number;
  item?: MediaViewerItem;
  serverId?: string;
  workflowId?: string;
  onSelect: (index: number) => void;
  onInteract: () => void;
  viewer?: SharedValue<number>;
  sideBySide: boolean;
  onReuseSettings?: (assetId: string) => void;
  onEditWorkflow?: () => void;
  onDelete: (item: MediaViewerItem) => Promise<void>;
  canUse: boolean;
}

export function ResultCaption({
  labels,
  frames,
  index,
  item,
  serverId,
  workflowId,
  onSelect,
  onInteract,
  viewer,
  sideBySide,
  onReuseSettings,
  onEditWorkflow,
  onDelete,
  canUse,
}: CaptionProps) {
  const c = useDesign();
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState<string>();
  const [remove, setRemove] = useState<string>();
  const [deleting, setDeleting] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const lockDelete = useRef(false);
  const [comparison, setComparison] = useState<ReturnType<typeof comparisonPair>>();
  const { canShare, busy, save, share, source, canSetThumbnail, setThumbnail, openWorkflow } = useMediaViewerActions({
    serverId,
    workflowId,
    current: item,
  });
  const sending = useRef(false);
  const perform = async (action: typeof save) => {
    if (sending.current || !item) return;
    sending.current = true;
    onInteract();
    try {
      await action(item);
    } finally {
      sending.current = false;
    }
  };
  const options = useMemo(
    () =>
      labels.map((entry, i) => {
        const frame = frames[i];
        return {
          value: String(i),
          label: entry.spoken,
          displayLabel: entry.title,
          description: [entry.detail, `${i + 1} of ${labels.length}`].filter(Boolean).join(' · '),
          icon: frame ? <WorkPrint uri={frame.uri} video={frame.kind === 'video'} id={frame.assetId} /> : undefined,
        };
      }),
    [frames, labels],
  );
  const obscured = !!viewer;
  const fade = useResultVisibility(viewer, 'chrome');
  const { short } = useRunLayout();
  const ribbon = useRunRow('results', 0);
  const tools = useRunRow('results', 1);
  const target = JSON.stringify([serverId, workflowId, item?.assetId, item?.uri, index]);
  const [sharing, setSharing] = useState<typeof source>();
  const interactable = !busy && !obscured && canUse && !deleting && !sharing;
  const showShare = () => {
    if (!interactable || !item || !canShare) return;
    if (!source || source.asset.id !== item.assetId) return void perform(share);
    onInteract();
    setSharing(source);
  };
  const ask = item?.assetId ? () => router.push({ pathname: '/agent', params: { assetId: item.assetId } }) : undefined;
  const bindSave = usePressTarget(
    target,
    item && interactable ? () => void perform(save) : undefined,
    undefined,
    onInteract,
  );
  const bindShare = usePressTarget(
    target,
    item && canShare && interactable ? showShare : undefined,
    undefined,
    onInteract,
  );
  const bindAsk = usePressTarget(target, interactable ? ask : undefined, undefined, onInteract);
  const current = labels[index];
  const multiple = labels.length > 1;
  const pair = comparisonPair(frames, index);
  const assetId = item?.assetId;
  const compare = usePressTarget(
    target,
    pair && interactable ? () => setComparison(pair) : undefined,
    undefined,
    onInteract,
  );
  const choose = usePressTarget(
    target,
    multiple && canUse && !obscured ? () => setOpen(true) : undefined,
    undefined,
    onInteract,
  );
  if (!current) return null;
  const entries = workActions(item, {
    saved: !!assetId && !!source,
    share: canShare,
    thumbnail: canSetThumbnail,
    parameters: !!assetId && !!onReuseSettings,
    edit: !!onEditWorkflow,
    remove: !!assetId,
  });
  const noun = item?.kind === 'video' ? 'video' : 'image';
  const confirmRemove = async () => {
    if (lockDelete.current || !item || target !== remove) return;
    lockDelete.current = true;
    setDeleting(true);
    try {
      await onDelete(item);
      setRemove(undefined);
    } catch {
      setDeleteFailed(true);
    } finally {
      lockDelete.current = false;
      setDeleting(false);
    }
  };
  const caption = (
    <View style={{ minHeight: t.height.touch, justifyContent: 'center', gap: t.layout.badgeY }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.label }}>
        <Copy style={{ fontFamily: t.font.semibold, flexShrink: 1 }} numberOfLines={1} ellipsizeMode="middle">
          {current.title}
        </Copy>
        {multiple && <ChevronDown size={t.icon.micro} color={c.secondary} />}
        {current.id && labels.some((other) => other.title === current.title && other.id !== current.id) && (
          <Copy mono size="metadata" muted numberOfLines={1} style={{ maxWidth: '42%' }}>
            {current.id}
          </Copy>
        )}
      </View>
      {item && !obscured && <ResultBadge label={current} index={index} total={labels.length} />}
    </View>
  );
  return (
    <Animated.View
      onTouchStart={onInteract}
      pointerEvents={obscured ? 'none' : 'auto'}
      accessibilityElementsHidden={obscured}
      importantForAccessibility={obscured ? 'no-hide-descendants' : 'auto'}
      style={[sideBySide && { flex: 1.18, justifyContent: 'center' }, fade]}
    >
      <Animated.View
        style={[styles.line, short && { marginTop: t.layout.label, marginBottom: t.layout.label }, ribbon]}
      >
        <ResultStrip labels={labels} frames={frames} index={index} onSelect={onSelect} />
        <View style={{ flex: 1, minWidth: 0, marginLeft: t.layout.related }}>
          {multiple ? (
            <PressSurface
              testID="run-choose-output"
              accessibilityRole="button"
              accessibilityLabel={`Choose output · ${current.spoken}`}
              {...choose}
            >
              {caption}
            </PressSurface>
          ) : (
            caption
          )}
        </View>
        {pair && (
          <PressSurface
            testID="run-compare"
            accessibilityRole="button"
            accessibilityLabel="Compare images"
            {...compare}
            style={styles.tool}
            feedback="wash"
            radius={t.radius.pill}
          >
            <Compare color={c.ink} size={t.icon.large} />
          </PressSurface>
        )}
        {!!entries.length && obscured && <View style={styles.tool} />}
        {!!entries.length && !obscured && (
          <ViewerOverflowMenu
            key={target}
            subject={target}
            title={current.title}
            entries={entries}
            disabled={!interactable}
            onEngage={onInteract}
            onSelect={(key) => {
              onInteract();
              if (key === 'edit') onEditWorkflow?.();
              if (key === 'parameters' && assetId) onReuseSettings?.(assetId);
              if (key === 'assistant') ask?.();
              if (key === 'save') void perform(save);
              if (key === 'share') showShare();
              if (key === 'delete' && assetId) {
                setDeleteFailed(false);
                setRemove(target);
              }
              if (key === 'details') setDetails(source?.asset.id);
              if (key === 'thumbnail') void perform(setThumbnail);
            }}
          />
        )}
      </Animated.View>
      {item && (
        <Animated.View style={[styles.operations, { borderColor: c.subtle }, tools]}>
          <Action
            testID="run-save-result"
            kind="text"
            label={Platform.OS === 'web' ? 'Download' : 'Save to Photos'}
            icon={Download}
            disabled={!!busy}
            loading={busy === 'save'}
            {...bindSave}
          >
            {Platform.OS === 'web' ? 'Download' : 'Save'}
          </Action>
          {canShare && (
            <Action
              testID="run-share-result"
              kind="text"
              label="Share"
              icon={Share}
              disabled={!!busy}
              loading={busy === 'share'}
              {...bindShare}
            >
              Share
            </Action>
          )}
          {assetId && (
            <Action testID="run-ask-result" kind="text" label="Ask assistant" icon={MessageCircle} {...bindAsk}>
              Ask
            </Action>
          )}
        </Animated.View>
      )}
      {sharing && (
        <ShareWork
          source={sharing}
          onClose={() => setSharing(undefined)}
          onLeave={(next) => {
            setSharing(undefined);
            next();
          }}
        />
      )}
      {source && !obscured && (
        <ViewerDetailsSheet
          key={source.asset.id}
          source={source}
          open={details === source.asset.id}
          onClose={() => setDetails(undefined)}
          onOpenWorkflow={onEditWorkflow ?? openWorkflow}
          onParameters={assetId && onReuseSettings ? () => onReuseSettings(assetId) : undefined}
        />
      )}
      {comparison && (
        <ResultCompare
          pair={comparison}
          renderInspection={(item, close) => (
            <MediaViewer viewOnly items={[item]} visible initialIndex={0} onClose={close} />
          )}
          frames={frames}
          labels={labels}
          onClose={() => setComparison(undefined)}
          onSelect={onSelect}
        />
      )}
      {remove === target && (
        <ConfirmDialog
          isOpen
          destructive
          title={`Delete ${noun}?`}
          description={
            deleteFailed
              ? 'It could not be deleted. Try again.'
              : `The ${noun} is removed from Comfy Portal. This cannot be undone.`
          }
          confirmText={`Delete ${noun}`}
          onClose={() => {
            if (!lockDelete.current) setRemove(undefined);
          }}
          onConfirm={confirmRemove}
          loading={deleting}
        />
      )}
      <SearchableBottomSheet
        isVisible={open && multiple}
        onClose={() => setOpen(false)}
        title="Outputs"
        searchNoun="outputs"
        showSearch={labels.length > 8}
        options={options}
        value={String(index)}
        onSelect={(value) => {
          setOpen(false);
          onSelect(Number(value));
        }}
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', marginTop: t.layout.field, marginBottom: t.layout.inset },
  operations: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: t.layout.label,
  },
  proof: {
    width: PROOF_WIDTH,
    height: PROOF_HEIGHT,
    borderWidth: 1.5,
    padding: t.layout.badgeY,
    borderRadius: t.radius.choiceThumb,
  },
  print: { flex: 1, alignItems: 'center', justifyContent: 'center', borderRadius: t.radius.small, overflow: 'hidden' },
  tool: { width: t.height.touch, height: t.height.touch, justifyContent: 'center', alignItems: 'center' },
});
