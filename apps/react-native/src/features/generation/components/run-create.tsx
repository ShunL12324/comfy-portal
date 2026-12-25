import { workTitle } from '@/features/generation/utils/result-labels';
import { usePrintSlot, workflowPlate } from '@/features/workflow/components/print-relay';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, Title, useDesign } from '@/components/ui/design-system/primitives';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ArrowUp, Continue, GalleryStack, Search } from '@/constants/icons';
import { useNodeDisplayModel } from '@/features/comfy-node/components/node-display/node-display-provider';
import { NodeRow } from '@/features/comfy-node/components/node-display/run-node-list';
import { MediaViewer, type MediaViewerItem } from '@/features/gallery/components/media-viewer';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { useGenerationStatus } from '@/features/generation/context/generation-context';
import { runKeyFor } from '@/features/generation/utils/job-identity';
import { indexResults } from '@/features/generation/utils/result-assets';
import { WorkflowPrint } from '@/features/workflow/components/workflow-print';
import type { Workflow } from '@/features/workflow/types';
import { withOpacity } from '@/utils/color';
import Animated, { Easing, useSharedValue, useAnimatedStyle, withDelay, withTiming } from 'react-native-reanimated';
import { usePlate, usePrintTag, useRunRow } from './run-stage';
import type { RunEntrance } from './run-entrance';
import { useRunLayout } from './run-layout';
import { Image } from 'expo-image';
import { useLayoutEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

interface CreateProps {
  entrance?: RunEntrance;
  workflowId: string;
  progress?: React.ReactNode;
  destination?: string;
  thumbnail?: string;
  source?: MediaAsset;
  hasResults: boolean;
  arriving?: boolean;
  entryPrint?: string;
  selectedId?: string;
  active: boolean;
  onOpen: (nodeId: string) => void;
  onBrowse: () => void;
  defaults?: Workflow;
  onSearch?: () => void;
  onResults: () => void;
}

/** The cover is a reference, not a generated output. It stays in place through
 * acceptance and execution. A saved work replaces it only after an actual save. */
export function RunCreate({
  entrance,
  workflowId,
  destination,
  thumbnail,
  source,
  hasResults,
  arriving,
  entryPrint,
  selectedId,
  active,
  onOpen,
  onBrowse,
  defaults,
  onSearch,
  onResults,
  progress,
}: CreateProps) {
  const model = useNodeDisplayModel();
  const c = useDesign();
  const [viewer, setViewer] = useState<MediaViewerItem>();
  const [unavailable, setUnavailable] = useState<string>();
  const { gutter, short, marginTop, maxWidth, sideways: horizontal } = useRunLayout();
  const [peeking, setPeeking] = useState(false);
  const { generatedMedia, resultsKey, assetIds } = useGenerationStatus();
  const selected = useMediaStore(({ assets }) => {
    if (hasResults) {
      if (selectedId) {
        return assets.find(
          (asset) =>
            asset.id === selectedId &&
            asset.workflowId === workflowId &&
            asset.serverId === model.serverId &&
            generatedMedia.some(
              (path, index) => path === asset.path && (!assetIds?.[index] || assetIds[index] === asset.id),
            ),
        );
      }
      // The pager may never have opened (a save landed during an edit).
      // Resolve the first current output, never the newest unrelated file.
      const uri = generatedMedia[0];
      if (!uri) return undefined;
      return indexResults(new Set([uri]), assets, { resultsKey, serverId: model.serverId, workflowId })(
        uri,
        assetIds?.[0],
      ).asset;
    }
    if (thumbnail && !entryPrint) return undefined;
    return assets.find(
      (asset) =>
        (!thumbnail || asset.id === entryPrint) &&
        asset.serverId === model.serverId &&
        asset.workflowId === workflowId &&
        !!asset.path &&
        asset.path !== unavailable &&
        asset.kind === 'image' &&
        asset.metadata.destination === destination &&
        (!asset.metadata.producedBy?.workflowBindingId || asset.metadata.producedBy.workflowBindingId === workflowId) &&
        // Saving updates the library before Results claims the new image.
        // Keep the previous plate until this job's entrance has finished.
        (!arriving || !asset.metadata.promptId || runKeyFor(asset.metadata.promptId, destination) !== resultsKey),
    );
  });
  const work = source ?? selected;
  const still = useVideoStill(work?.kind === 'video' ? work.path : undefined);
  const uri = work?.kind === 'video' ? still : (work?.path ?? thumbnail);
  const available = !!uri && uri !== unavailable;
  const count = Object.keys(model.workflow).length;
  const compact = !!source || count > 12 || !available;
  const sideways = !compact && horizontal;
  const pins = model.pins.flatMap((id) => {
    const item = model.itemOf(id);
    return item?.kind === 'node' ? [item] : [];
  });
  const preview = () => {
    if (!source && hasResults) return onResults();
    if (work) setViewer({ uri: work.path, kind: work.kind, assetId: work.id });
    else if (uri) setViewer({ uri, kind: 'image' });
  };
  const canView = available || hasResults;
  const printBox = useRef<View>(null);
  const plate = usePlate('create', printBox, available ? (work?.id ?? uri) : undefined, uri ?? undefined, available);
  const { box: marker, style: markerStyle } = usePrintTag('chip', hasResults && !compact);
  const heading = useRunRow('create', 0);
  const overflow = useRunRow('create', 3);
  const openCover = usePressTarget(JSON.stringify([hasResults, resultsKey, work?.id, uri]), preview, plate.ready);
  const radius = compact ? t.radius.choiceThumb : t.print.radius;
  const travel = usePrintSlot(
    source ? 'source' : 'cover',
    source?.id ?? workflowPlate(model.serverId, workflowId, destination),
    available && work?.kind !== 'video' ? uri : undefined,
    printBox,
    radius,
    { pattern: !source && !available ? workflowId : undefined },
  );
  const { caption, rows } = useSourceEntry(source ? travel.start : undefined);
  const arrow = (color: string, mark = false) => (
    <View style={{ marginLeft: mark ? -t.print.metaGap : undefined, transform: [{ rotate: '90deg' }] }}>
      <ArrowUp
        size={mark ? t.icon.small : t.icon.control}
        strokeWidth={iconStroke(mark ? t.icon.small : t.icon.control)}
        color={color}
      />
    </View>
  );
  const cover = (
    <Animated.View
      ref={printBox}
      collapsable={false}
      style={[
        {
          width: compact ? (source ? t.height.touch : t.print.mini) : '100%',
          aspectRatio: 4 / 5,
          borderRadius: radius,
          backgroundColor: travel.covered ? 'transparent' : c.well,
          overflow: 'hidden',
        },
        plate.style,
      ]}
    >
      {available ? (
        <Image
          source={{ uri }}
          recyclingKey={uri}
          style={[StyleSheet.absoluteFill, { opacity: travel.covered ? 0 : 1 }]}
          contentFit={!source && hasResults && !compact ? 'contain' : 'cover'}
          cachePolicy="memory-disk"
          onDisplay={() => {
            plate.shown();
            travel.loaded();
          }}
          onError={() => {
            plate.shown();
            travel.failed();
            setUnavailable(uri);
          }}
        />
      ) : (
        <View style={[StyleSheet.absoluteFill, { opacity: travel.covered ? 0 : 1 }]}>
          <WorkflowPrint id={workflowId} />
        </View>
      )}
      {!compact && hasResults ? (
        <Animated.View
          ref={marker}
          collapsable={false}
          testID="run-view-results"
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              bottom: short ? t.layout.related : t.layout.field,
              left: short ? t.layout.related : t.layout.field,
              paddingLeft: t.layout.rowY,
              paddingRight: t.layout.field,
              paddingVertical: short ? t.layout.iconLabel : t.print.chipY,
              borderRadius: t.radius.pill,
              backgroundColor: withOpacity(c.media, 0.65),
              flexDirection: 'row',
              gap: t.print.taskGap,
              alignItems: 'center',
            },
            markerStyle,
          ]}
        >
          <GalleryStack size={t.icon.medium} color={c.onMedia} />
          <Copy size={short ? 'metadata' : 'label'} style={{ fontFamily: t.font.medium, color: c.onMedia }}>
            Results
          </Copy>
          {arrow(c.onMedia, true)}
        </Animated.View>
      ) : !compact && active ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              top: 11,
              left: 11,
              paddingHorizontal: t.layout.rowY,
              paddingVertical: t.print.coverY,
              borderRadius: t.radius.pill,
              backgroundColor: withOpacity(c.media, 0.5),
            },
            heading,
          ]}
        >
          <Copy size="metadata" style={{ color: c.onMedia }}>
            Cover
          </Copy>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
  const thumb = (
    <PressSurface
      testID="run-cover"
      accessibilityRole="button"
      accessibilityLabel={hasResults ? 'View results' : 'Preview cover'}
      disabled={!canView}
      feedback="media"
      radius={radius}
      {...openCover}
      outerStyle={
        compact
          ? undefined
          : {
              width: sideways ? '41%' : '100%',
              maxWidth,
              alignSelf: 'center',
              marginLeft: sideways ? gutter : 0,
            }
      }
    >
      <Animated.View style={entrance?.print}>{cover}</Animated.View>
    </PressSurface>
  );
  const link = (
    <PressSurface
      testID="run-view-results"
      accessibilityRole="button"
      accessibilityLabel="View results"
      onPress={onResults}
      style={{
        minHeight: t.height.touch,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.related,
        ...(source ? { padding: t.layout.related, borderRadius: t.radius.choice, backgroundColor: c.well } : {}),
      }}
    >
      {source && selected?.kind === 'image' && (
        <Image
          source={{ uri: selected.path }}
          style={{
            width: t.height.touch,
            aspectRatio: 4 / 5,
            borderRadius: t.radius.choiceThumb,
          }}
          contentFit="cover"
        />
      )}
      <Copy size="section" style={{ flex: source ? 1 : undefined, fontFamily: t.font.medium }}>
        Results
      </Copy>
      {arrow(c.ink)}
    </PressSurface>
  );
  return (
    <>
      <View style={{ flex: 1, flexDirection: sideways ? 'row' : 'column' }}>
        {travel.register}
        {sideways && thumb}
        <ScrollView
          testID="run-create"
          onScrollBeginDrag={travel.context?.stop}
          style={{ flex: 1 }}
          automaticallyAdjustContentInsets={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: gutter,
            paddingTop: marginTop + (compact ? t.layout.status : 0),
            paddingBottom: t.layout.field,
            gap: source ? t.print.sourceGap : compact ? t.layout.inset : t.layout.rowY,
          }}
        >
          {progress ? (
            <>
              {!sideways && (compact ? <View style={{ alignSelf: 'center' }}>{thumb}</View> : thumb)}
              {progress}
            </>
          ) : (
            <>
              {source ? (
                <PressSurface
                  testID="run-original"
                  accessibilityRole="button"
                  accessibilityLabel="View original"
                  onPress={preview}
                  onLongPress={available ? () => setPeeking(true) : undefined}
                  onPressOut={() => setPeeking(false)}
                  radius={t.radius.choice}
                  style={{
                    flexDirection: 'row',
                    gap: t.print.rowGap,
                    alignItems: 'center',
                    padding: t.layout.related,
                    paddingRight: t.print.rowGap,
                    backgroundColor: c.well,
                    borderRadius: t.radius.choice,
                  }}
                >
                  {cover}
                  <Animated.View style={caption}>
                    <Animated.View style={[{ gap: t.print.metaGap }, heading]}>
                      <Copy muted size="label" numberOfLines={1}>
                        From {source.metadata.producedBy?.workflowName || 'saved result'}
                      </Copy>
                      <Copy size="section" numberOfLines={1}>
                        {workTitle(source.metadata) || (source.kind === 'video' ? 'Video' : 'Image')}
                      </Copy>
                    </Animated.View>
                  </Animated.View>
                  <Animated.View style={heading}>
                    <Continue size={t.icon.large} color={c.secondary} active />
                  </Animated.View>
                </PressSurface>
              ) : compact ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.print.rowGap }}>
                  {thumb}
                  <Animated.View
                    style={[
                      { flex: 1, flexDirection: 'row', gap: t.print.rowGap, alignItems: 'center' },
                      entrance?.labels,
                    ]}
                  >
                    <Animated.View style={[{ flex: 1, gap: t.print.metaGap }, heading]}>
                      <Title>Pinned</Title>
                      <Copy muted size="metadata">
                        {pins.length} of {count} {count === 1 ? 'node' : 'nodes'}
                      </Copy>
                    </Animated.View>
                    <Animated.View style={heading}>
                      {hasResults ? (
                        link
                      ) : (
                        <Action
                          testID="run-search-nodes"
                          icon={Search}
                          iconSize={t.icon.large}
                          label="Search nodes"
                          kind="text"
                          onPress={onSearch ?? onBrowse}
                        />
                      )}
                    </Animated.View>
                  </Animated.View>
                </View>
              ) : !sideways ? (
                thumb
              ) : null}
              <Animated.View style={source ? rows : entrance?.rows}>
                {pins.map((item, i) => {
                  const original = defaults?.[item.id]?.inputs;
                  const changed =
                    !!original &&
                    original !== item.node.inputs &&
                    JSON.stringify(original) !== JSON.stringify(item.node.inputs);
                  return (
                    <PinRow key={item.id} order={i + (compact ? 1 : 0)}>
                      {!!i && <View style={{ backgroundColor: c.subtle, height: t.segments.edge }} />}
                      <NodeRow item={item} preview={{ singleLine: short, changed }} onOpen={onOpen} />
                    </PinRow>
                  );
                })}
                {!pins.length && (
                  <Animated.View
                    style={[{ padding: t.layout.inset, gap: t.layout.related, alignItems: 'center' }, heading]}
                  >
                    <Copy size="section">No pins yet</Copy>
                    <Copy muted>Pin a node to keep it here.</Copy>
                    <Action kind="secondary" onPress={onBrowse}>
                      Browse nodes
                    </Action>
                  </Animated.View>
                )}
              </Animated.View>
              {!!source && hasResults && <Animated.View style={overflow}>{link}</Animated.View>}
            </>
          )}
        </ScrollView>
      </View>
      {peeking && available && (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: c.paper }]}>
          <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="contain" />
        </View>
      )}
      {!!viewer && (
        <MediaViewer
          items={[viewer]}
          initialIndex={0}
          visible
          viewOnly={!viewer.assetId}
          onClose={() => setViewer(undefined)}
        />
      )}
    </>
  );
}

function PinRow({ order, children }: React.PropsWithChildren<{ order: number }>) {
  const motion = useRunRow('create', order);
  return <Animated.View style={motion}>{children}</Animated.View>;
}

function useSourceEntry(start?: { x: number; width: number; height: number }) {
  const caption = useSharedValue(1);
  const rows = useSharedValue(1);
  useLayoutEffect(() => {
    if (!start) {
      caption.set(1);
      rows.set(1);
      return;
    }
    rows.set(0);
    caption.set(0);
    rows.set(
      withDelay(
        start.height > 400 ? 172 : 139,
        withTiming(1, { duration: 182, easing: Easing.bezier(0.19, 0.82, 0.22, 1) }),
      ),
    );
    caption.set(
      withDelay(
        start.x + start.width - t.layout.gutter > 450 ? 223 : 199,
        withTiming(1, { duration: 141, easing: Easing.bezier(0.23, 0.68, 0.13, 1) }),
      ),
    );
  }, [start, caption, rows]);
  return {
    caption: useAnimatedStyle(() => ({ flex: 1, opacity: caption.get() })),
    rows: useAnimatedStyle(() => ({ opacity: rows.get(), transform: [{ translateY: 7 * (1 - rows.get()) }] })),
  };
}
