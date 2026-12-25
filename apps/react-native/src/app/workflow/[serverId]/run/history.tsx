import { selectionLayout } from '@/features/gallery/utils/media-selection';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Keyboard, useWindowDimensions, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/self-ui/empty-state';
import { usePageGutter } from '@/hooks/use-device-layout';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { SearchField } from '@/components/ui/design-system/search-field';
import { GalleryActions } from '@/features/gallery/components/gallery-actions';
import { galleryDay, matchingWorks } from '@/features/gallery/utils/gallery-grid';

import { BarText } from '@/components/ui/design-system/bar-actions';
import { useMediaGridMotion } from '@/components/ui/design-system/interaction-motion';

import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { fillViewport } from '@/components/ui/design-system/scroll-fill';
import { SheetLoading } from '@/components/ui/design-system/sheet-content';
import { designTokens as t } from '@/constants/design-tokens';
import { History, Clock, AlertCircle } from '@/constants/icons';
import { MediaSelectionAppBar } from '@/features/gallery/components/media-selection-app-bar';
import { MediaTile } from '@/features/gallery/components/media-tile';
import { MediaViewer, type MediaViewerItem } from '@/features/gallery/components/media-viewer';
import { useMediaSelection, type MediaSelection } from '@/features/gallery/hooks/use-media-selection';
import {
  useMediaSelectionActions,
  type MediaSelectionActions,
} from '@/features/gallery/hooks/use-media-selection-actions';
import { useMediaTileRects } from '@/features/gallery/hooks/use-media-tile-rects';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { MediaDeletionError } from '@/features/gallery/utils/media-deletion';
import { openHistoricalRun } from '@/features/generation/components/history-target';
import {
  COLUMNS,
  GAP,
  GRID_TOP,
  MIN_HEADING_HEIGHT,
  historyRows,
  historyRuns,
  type HistoryRow,
  type HistoryRun,
} from '@/features/generation/utils/run-history';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { deleteGeneratedMedia, getGeneratedMedia } from '@/services/image-storage';
import { formatDateTime } from '@/utils/format';
import { AppToast } from '@/utils/toast';

type Preview = { key: string; index: number };
type HistoryLineProps = {
  row: HistoryRow;
  size: number;
  busy: MediaSelectionActions['busy'];
  selection: MediaSelection;
  onOpen: (run: HistoryRun, index: number, asResults: boolean) => void;
  registerTile: (uri: string, view: View | null) => void;
};

const HistoryLine = memo(function HistoryLine({ row, size, busy, selection, onOpen, registerTile }: HistoryLineProps) {
  const { run, keys, start } = row;
  // Grid positions start again at each run. Deleting from the row above must not slide a
  // different run's first tile into the unused columns at the end of this one.
  const moveFor = useMediaGridMotion(keys, COLUMNS, size + GAP);
  const { active, toggle, begin, isSelected } = selection;
  const press = useCallback(
    (key: string) => {
      if (active) toggle(key);
      else onOpen(run, keys.indexOf(key), false);
    },
    [active, toggle, onOpen, run, keys],
  );
  const title = run.legacy ? 'Earlier results' : run.timestamp ? formatDateTime(new Date(run.timestamp)) : 'Saved run';

  const day = !run.legacy && run.timestamp ? new Date(run.timestamp) : undefined;
  const displayTitle = day
    ? galleryDay(day) +
      ' · ' +
      day.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    : title;
  const count = run.items.length === 1 ? '1 file' : run.items.length + ' files';
  return (
    <View style={{ paddingBottom: GAP }}>
      {start === 0 && (
        <Row
          style={{
            minHeight: MIN_HEADING_HEIGHT,
            paddingBottom: GAP,
            flexWrap: 'wrap',
            columnGap: GAP,
            rowGap: 0,
          }}
        >
          <Copy
            size="section"
            accessibilityRole="header"
            accessibilityLabel={title + ', ' + count}
            style={{ maxWidth: '100%', flexShrink: 0, fontFamily: t.font.medium }}
          >
            {displayTitle}
            <Copy size="label" muted>
              {' · ' + count}
            </Copy>
          </Copy>
          {!run.legacy && (
            // Leave the action's space in the flow during selection so neither
            // the tile nor the next run jumps. Disable touch and speech too.
            <View
              style={{ marginStart: 'auto', maxWidth: '100%', opacity: active ? 0 : 1 }}
              pointerEvents={active ? 'none' : 'auto'}
              aria-hidden={active}
              importantForAccessibility={active ? 'no-hide-descendants' : 'auto'}
            >
              <Action
                kind="text"
                label={`Open run, ${title}, item ${run.items[0].ordinal}`}
                disabled={active}
                onPress={active ? undefined : () => onOpen(run, 0, true)}
              >
                Open run →
              </Action>
            </View>
          )}
        </Row>
      )}
      <Row style={{ gap: GAP }}>
        {run.items.slice(start, start + COLUMNS).map((item, index) => {
          const key = keys[start + index];
          const selected = isSelected(key);
          const date = item.timestamp ? formatDateTime(new Date(item.timestamp)) : 'Date unknown';
          return (
            <MediaTile
              key={index}
              uri={item.url}
              assetId={item.assetId}
              kind={item.kind}
              size={size}
              height={(size * 5) / 4}
              description={`${date}, item ${item.ordinal}`}
              selecting={active}
              selected={selected}
              disabled={!!busy}
              removing={selected && busy === 'delete'}
              move={moveFor(key)}
              onPress={press}
              onLongPress={begin}
              onTileRef={registerTile}
            />
          );
        })}
      </Row>
    </View>
  );
});

const rowKey = (row: HistoryRow) => `${row.run.key}/${row.start}`;

export default function HistoryGalleryPage() {
  const { serverId, workflowId, fromRun } = useLocalSearchParams<{
    serverId: string;
    workflowId: string;
    fromRun?: string;
  }>();
  return (
    // Measure this stack page's local insets including rotation and split view.
    <SafeAreaProvider>
      <HistoryContents
        key={JSON.stringify([serverId, workflowId])}
        serverId={serverId}
        workflowId={workflowId}
        fromRun={fromRun}
      />
    </SafeAreaProvider>
  );
}

function HistoryContents({
  serverId,
  workflowId,
  fromRun,
}: {
  serverId: string;
  workflowId: string;
  fromRun?: string;
}) {
  const router = useRouter();
  const c = useDesign();
  const workflow = useWorkflowStore(
    (state) => state.workflow.find((item) => item.id === workflowId && item.serverId === serverId)?.name,
  );
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const gutter = usePageGutter();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [assets, setAssets] = useState<MediaAsset[]>([]);
  const [preview, setPreview] = useState<Preview>();
  const [width, setWidth] = useState(0);
  const reads = useRef<object | undefined>(undefined);
  const { bottom } = useSafeAreaInsets();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const runs = useMemo(() => historyRuns(assets), [assets]);
  // Search locates a run. Opening it must still include every file delivered together.
  const results = useMemo(() => {
    if (!query.trim()) return runs;
    const found = new Set(matchingWorks(assets, query).map((item) => item.id || item.path));
    return runs.filter((run) => run.items.some((item) => found.has(item.assetId || item.url)));
  }, [assets, query, runs]);
  const ids = useMemo(() => runs.flatMap((run) => run.items.map((item) => item.assetId || item.url)), [runs]);
  const visible = preview && runs.find((run) => run.key === preview.key);
  const viewerItems = useMemo(
    () => visible?.items.map(({ assetId, url, kind }) => ({ assetId, uri: url, kind })) ?? [],
    [visible],
  );
  const filteredIds = useMemo(
    () => (results === runs ? ids : results.flatMap((run) => run.items.map((item) => item.assetId || item.url))),
    [ids, runs, results],
  );
  const selection = useMediaSelection(filteredIds, ids);
  const { listRef, registerTile, getOriginRect } = useMediaTileRects<HistoryRow>();

  const search = (text: string) => {
    setQuery(text);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const stopSearch = () => {
    search('');
    setSearching(false);
    Keyboard.dismiss();
  };
  const reload = useCallback(() => {
    const id = {};
    reads.current = id;
    // loadHistoryMedia maps a failed read to an empty array. History distinguishes those states.
    return getGeneratedMedia(serverId, workflowId).then(
      (next) => {
        if (id !== reads.current) return;
        setAssets(next);
        setLoadError('');
        setLoaded(true);
      },
      () => {
        if (id !== reads.current) return;
        setLoadError('Couldn’t load history');
        setLoaded(true);
      },
    );
  }, [serverId, workflowId]);
  useEffect(() => {
    void reload();
    // A run can finish or receive a second image while History is open.
    // Read the complete group after its index commit, including replacements.
    const unsubscribe = useMediaStore.subscribe((state, old) => {
      if (state.assets === old.assets) return;
      const belongs = (item: MediaAsset) => item.serverId === serverId && item.workflowId === workflowId;
      const before = old.assets.filter(belongs);
      const next = state.assets.filter(belongs);
      const known = new Set(before);
      if (next.some((item) => !known.has(item))) void reload();
    });
    return () => {
      unsubscribe();
      reads.current = undefined;
    };
  }, [reload, serverId, workflowId]);

  const deleteMedia = useCallback(
    async (urls: string[], assetIds?: readonly string[]) => {
      const removed = new Map(urls.map((url, i) => [assetIds?.[i] ?? url, url]));
      try {
        await deleteGeneratedMedia(urls, assetIds);
      } catch (error) {
        if (error instanceof MediaDeletionError) {
          const failed = new Set(error.failed);
          for (const [key, path] of removed) if (failed.has(path)) removed.delete(key);
        } else removed.clear();
        throw error;
      } finally {
        // Reflect confirmed deletions even if the index cannot be reread. reload handles its
        // own read failure, so an original MediaDeletionError reaches the selection dialog intact.
        if (removed.size)
          setAssets((before) =>
            before.filter((item) => removed.get(assetIds ? item.id || item.path : item.path) !== item.path),
          );
        await reload();
      }
    },
    [reload],
  );
  const deleteFromViewer = useCallback(
    (item: MediaViewerItem) => deleteMedia([item.uri], item.assetId ? [item.assetId] : undefined),
    [deleteMedia],
  );
  const actions = useMediaSelectionActions(selection, deleteMedia, assets);
  const open = useCallback(
    (run: HistoryRun, index: number, asResults: boolean) => {
      if (index < 0) return;
      if (asResults && openHistoricalRun(fromRun, serverId, workflowId, run)) router.back();
      else setPreview({ key: run.key, index });
    },
    [fromRun, serverId, workflowId, router],
  );
  const close = useCallback(() => setPreview(undefined), []);
  const controls = selectionLayout(width || windowWidth - 2 * gutter, fontScale, ids.length);
  const size = Math.max(0, (width - GAP * (COLUMNS - 1)) / COLUMNS);
  const rows = useMemo(() => historyRows(results), [results]);
  const contentStyle = useMemo(
    () => fillViewport({ paddingTop: GRID_TOP, paddingBottom: t.layout.section + (selection.active ? 0 : bottom) }),
    [bottom, selection.active],
  );
  const retry = () => {
    setLoadError('');
    setLoaded(false);
    void reload();
  };
  const retryButton = (
    <Action kind="text" onPress={retry}>
      Retry
    </Action>
  );
  return (
    <>
      <BottomSheetModalProvider>
        <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: c.paper }}>
          <MediaSelectionAppBar
            title="History"
            subtitle={workflow}
            selection={selection}
            actions={actions}
            layout={controls}
            onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
            searching={searching}
            onSearch={ids.length ? (searching ? stopSearch : () => setSearching(true)) : undefined}
            idleRightElement={ids.length > 0 && <BarText onPress={() => selection.begin()}>Select</BarText>}
          />
          <View
            style={{
              flex: 1,
              paddingHorizontal: gutter,
              backgroundColor: c.paper,
              overflow: 'hidden',
            }}
          >
            {searching && !!ids.length && (
              <BottomSheetProvider isInSheet={false}>
                <SearchField
                  label="Search history"
                  autoFocus
                  value={query}
                  cancel="never"
                  onChange={search}
                  onCancel={stopSearch}
                />
              </BottomSheetProvider>
            )}
            {!!ids.length && (!!loadError || !loaded) && (
              <View style={{ paddingTop: t.layout.inset }}>
                {loadError ? (
                  <View
                    testID="history-read-error"
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                    }}
                  >
                    <Copy muted size="label">
                      Couldn’t refresh history
                    </Copy>
                    {retryButton}
                  </View>
                ) : (
                  <SheetLoading label="Reading saved results…" />
                )}
              </View>
            )}
            <FlatList
              testID="history-grid"
              automaticallyAdjustContentInsets={false}
              contentInsetAdjustmentBehavior="never"
              ref={listRef}
              data={rows}
              keyboardDismissMode="on-drag"
              keyboardShouldPersistTaps="handled"
              keyExtractor={rowKey}
              onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
              contentContainerStyle={contentStyle}
              initialNumToRender={8}
              maxToRenderPerBatch={4}
              windowSize={5}
              renderItem={({ item }) =>
                size > 0 ? (
                  <HistoryLine
                    row={item}
                    size={size}
                    busy={actions.busy}
                    selection={selection}
                    onOpen={open}
                    registerTile={registerTile}
                  />
                ) : null
              }
              ListEmptyComponent={
                <View style={{ flex: 1, paddingTop: t.layout.inset }}>
                  {!loaded ? (
                    <EmptyState align="center" title="Reading saved results…" icon={Clock} />
                  ) : loadError ? (
                    <EmptyState
                      testID="history-read-error"
                      align="center"
                      title={loadError}
                      icon={AlertCircle}
                      action={retryButton}
                    >
                      Saved files are still on this device.
                    </EmptyState>
                  ) : ids.length ? (
                    <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                      <Copy muted>No matches</Copy>
                      <Action kind="text" onPress={stopSearch}>
                        Show all
                      </Action>
                    </Row>
                  ) : (
                    <EmptyState icon={History} align="center" title="No runs yet">
                      Your saved results will appear here.
                    </EmptyState>
                  )}
                </View>
              }
            />
          </View>
          {selection.active && <GalleryActions actions={actions} selected={selection.selected} bottomInset={bottom} />}
          <MediaViewer
            items={viewerItems}
            initialIndex={preview?.index ?? 0}
            visible={!!preview}
            onClose={close}
            getOriginRect={getOriginRect}
            workflowId={workflowId}
            serverId={serverId}
            onDelete={deleteFromViewer}
          />
        </SafeAreaView>
      </BottomSheetModalProvider>
      <AppToast />
    </>
  );
}
