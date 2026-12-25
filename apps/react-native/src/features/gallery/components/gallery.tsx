import { selectionLayout } from '../utils/media-selection';
import { usePageGutter } from '@/hooks/use-device-layout';
import { showToast } from '@/utils/toast';
import { workName } from '@/features/generation/utils/result-labels';
import { useMediaGridMotion } from '@/components/ui/design-system/interaction-motion';
import { formatDateTime } from '@/utils/format';
import { spoken } from '@/utils/spoken';
import { mediaTime } from '../utils/media-time';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { SearchField } from '@/components/ui/design-system/search-field';
import { DAY_HEIGHT, GALLERY_GAP, galleryGrid, matchingWorks, type GalleryRow } from '../utils/gallery-grid';
import { GalleryActions } from './gallery-actions';
import { FilterChips } from '@/components/ui/design-system/filter-chips';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Keyboard, View, useWindowDimensions } from 'react-native';
import { deleteGeneratedMedia, pruneMissingMedia } from '@/services/image-storage';
import { useMediaStore } from '../stores/media-store';
import { useMediaSelection } from '../hooks/use-media-selection';
import { useMediaSelectionActions } from '../hooks/use-media-selection-actions';
import { useMediaTileRects } from '../hooks/use-media-tile-rects';
import { EmptyState } from '@/components/self-ui/empty-state';
import { MediaSelectionAppBar } from './media-selection-app-bar';
import { MediaTile } from './media-tile';
import { MediaViewer, type MediaViewerItem } from './media-viewer';
import { designTokens as t } from '@/constants/design-tokens';
import { Images } from '@/constants/icons';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { BarText } from '@/components/ui/design-system/bar-actions';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { indicatorInsets } from '@/hooks/use-floating-insets';

const deleteOne = (item: MediaViewerItem) =>
  deleteGeneratedMedia([item.uri], item.assetId ? [item.assetId] : undefined);
const positionKey = (_: unknown, index: number) => String(index);

// Keep native image views in position-keyed rows across queries and filters.
// Only the first row of a day spends space on a heading.
export function Gallery({
  serverId,
  title = 'Gallery',
  bottomInset = 0,
}: {
  serverId?: string;
  title?: string;
  /** Room below the grid for the home indicator, when nothing else on the screen keeps it clear. */
  bottomInset?: number;
}) {
  const all = useMediaStore((state) => state.assets);
  const frame = useFloatingBar();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const gutter = usePageGutter();
  // Entries whose file was deleted elsewhere would otherwise show as blank tiles.
  useEffect(() => {
    let live = true;
    void pruneMissingMedia().then(
      (count) => {
        if (count && live) showToast.info('Unavailable files removed from this list');
      },
      (error) => console.warn('Could not clean up the gallery index', error),
    );
    return () => {
      live = false;
    };
  }, []);
  const [filter, setFilter] = useState('All');
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  // Unset until measured. Starting from a guessed width drew one frame of
  // wrongly sized tiles that visibly jumped once onLayout arrived; an empty
  // frame is quieter than a wrong one.
  const [width, setWidth] = useState<number>();
  // The viewer opens on an item, not an index, so the tiles' press handler does
  // not depend on the filtered list and survives a filter switch.
  const [covered, setCovered] = useState<string>();
  const [previewId, setPreviewId] = useState<string | null>(null);
  const scoped = useMemo(() => (serverId ? all.filter((asset) => asset.serverId === serverId) : all), [all, serverId]);
  const collection = useMemo(() => scoped.map((asset) => asset.id || asset.path), [scoped]);
  const ordinals = useMemo(() => new Map(collection.map((id, index) => [id, index + 1])), [collection]);
  const matches = useMemo(() => matchingWorks(scoped, query), [scoped, query]);
  const images = useMemo(() => matches.filter((asset) => asset.kind === 'image').length, [matches]);
  const assets = useMemo(
    () =>
      filter === 'All' ? matches : matches.filter((asset) => asset.kind === (filter === 'Images' ? 'image' : 'video')),
    [matches, filter],
  );
  const viewerItems = useMemo<MediaViewerItem[]>(
    () => assets.map((asset) => ({ uri: asset.path, kind: asset.kind, assetId: asset.id })),
    [assets],
  );
  const ids = useMemo(() => assets.map((asset) => asset.id || asset.path), [assets]);
  const selection = useMediaSelection(ids, collection);
  const { listRef: gridRef, registerTile, getOriginRect } = useMediaTileRects<GalleryRow>();
  const { active: selecting, toggle, begin } = selection;
  const closePreview = useCallback(() => {
    setPreviewId(null);
    setCovered(undefined);
  }, []);
  const coverOrigin = useCallback((item: MediaViewerItem) => {
    setCovered(item.assetId);
  }, []);
  const viewerSelected = useCallback(
    (index: number) => {
      setCovered((old) => (old === viewerItems[index]?.assetId ? old : undefined));
    },
    [viewerItems],
  );
  const openOrToggle = useCallback(
    (id: string) => {
      if (selecting) toggle(id);
      else {
        if (searching) Keyboard.dismiss();
        setPreviewId(id);
      }
    },
    [selecting, toggle, searching],
  );
  const selectionActions = useMediaSelectionActions(selection, deleteGeneratedMedia, scoped);
  const hasMedia = scoped.length > 0;
  const columns = width === undefined || width < 480 ? 3 : width < 700 ? 4 : 5;
  const size = width === undefined ? 0 : (width - (columns - 1) * GALLERY_GAP) / columns;
  const height = (size * 5) / 4;
  const grid = useMemo(() => galleryGrid(assets, columns, height), [assets, columns, height]);
  const displacement = useMediaGridMotion(grid.positions, columns, size + GALLERY_GAP);
  // The common grid rule supplies horizontal pitch. Only a true adjacent
  // vertical move needs the extra height of a 4:5 cell.
  const moves = useMemo(
    () =>
      new Map(
        ids.map((id) => {
          const move = displacement(id);
          return [id, move && !move.fade && move.y ? { ...move, y: Math.sign(move.y) * (height + GALLERY_GAP) } : move];
        }),
      ),
    [displacement, ids, height],
  );
  const search = (text: string) => {
    setQuery(text);
    gridRef.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const stopSearch = () => {
    search('');
    setSearching(false);
    Keyboard.dismiss();
  };
  const changeFilter = useCallback(
    (value: string) => {
      setFilter(value);
      gridRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [gridRef],
  );
  const { busy } = selectionActions;
  const { isSelected } = selection;
  const renderTile = useCallback(
    (item: (typeof assets)[number], column: number) => {
      const key = item.id || item.path;
      const selected = isSelected(key);
      const timestamp = mediaTime(item.metadata.timestamp);
      return (
        <MediaTile
          key={column}
          height={height}
          covered={covered === key}
          uri={item.path}
          assetId={item.id}
          kind={item.kind}
          description={spoken(
            workName(item.metadata.producedBy?.workflowName),
            timestamp ? formatDateTime(new Date(timestamp)) : undefined,
            `Item ${ordinals.get(key)}`,
          )}
          size={size}
          selecting={selecting}
          selected={selected}
          move={moves.get(key)}
          disabled={!!busy}
          removing={selected && busy === 'delete'}
          onPress={openOrToggle}
          onLongPress={begin}
          onTileRef={registerTile}
        />
      );
    },
    [size, height, covered, selecting, isSelected, openOrToggle, begin, registerTile, ordinals, moves, busy],
  );
  const renderRow = useCallback(
    ({ item }: { item: GalleryRow }) => (
      <View style={{ height: item.length }}>
        {item.heading && (
          <View style={{ height: DAY_HEIGHT, justifyContent: 'center' }}>
            <Copy accessibilityRole="header" size="heading" numberOfLines={1} style={{ fontFamily: t.font.medium }}>
              {item.heading}
            </Copy>
          </View>
        )}
        <View style={{ flexDirection: 'row', gap: GALLERY_GAP }}>{item.items.map(renderTile)}</View>
      </View>
    ),
    [renderTile],
  );
  const listBottom = selection.active ? 0 : bottomInset;
  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <>
          <MediaSelectionAppBar
            title={title}
            layout={selectionLayout(width || windowWidth - 2 * gutter, fontScale, collection.length)}
            searching={searching}
            onSearch={hasMedia ? (searching ? stopSearch : () => setSearching(true)) : undefined}
            selection={selection}
            actions={selectionActions}
            idleRightElement={
              // A long-press on a tile starts selecting too.
              hasMedia ? <BarText onPress={() => begin()}>Select</BarText> : undefined
            }
          />
          {hasMedia && (
            <View style={{ paddingHorizontal: gutter, paddingTop: t.print.coverY, gap: t.print.rowTiny }}>
              {searching && (
                <BottomSheetProvider isInSheet={false}>
                  <SearchField
                    label="Search works"
                    autoFocus
                    cancel="never"
                    value={query}
                    onChange={search}
                    onCancel={stopSearch}
                  />
                </BottomSheetProvider>
              )}
              <FilterChips
                uniform
                label="Media type"
                value={filter}
                onChange={changeFilter}
                // The media is on the device: every chip counts (style-audit decision 6.1).
                options={[
                  { value: 'All', label: 'All', count: matches.length },
                  { value: 'Images', label: 'Images', count: images },
                  { value: 'Videos', label: 'Videos', count: matches.length - images },
                ]}
              />
            </View>
          )}
        </>
      }
    >
      <View style={{ flex: 1, paddingHorizontal: gutter }}>
        <View style={{ flex: 1 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {width !== undefined && (
            <FlatList
              ref={gridRef}
              key={columns}
              data={grid.rows}
              testID="gallery-grid"
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              keyExtractor={positionKey}
              {...indicatorInsets({ top: frame.insets.top, bottom: listBottom })}
              contentContainerStyle={{
                flexGrow: 1,
                paddingTop: frame.insets.top,
                paddingBottom: gutter + listBottom,
              }}
              /**
               * Bounded so the number of mounted tiles stays proportional to what is
               * on screen. At the default windowSize of 21 the list keeps ten
               * viewports of tiles mounted either side of the visible one — roughly
               * 380 tiles on a phone at three columns — and since the pool became
               * global this list is the user's whole history rather than one
               * workflow's output. Five viewports' worth is enough to scroll
               * smoothly. Video tiles show cached stills, not players (see
               * `useVideoStill`), so a tile costs one image view either way.
               *
               * `removeClippedSubviews` is deliberately not set: it has a history of
               * blanking cells on iOS.
               */
              windowSize={5}
              initialNumToRender={8}
              maxToRenderPerBatch={4}
              // VirtualizedList receives rows, so both batch sizes and offsets use row indices.
              getItemLayout={(_, index) => ({
                length: grid.rows[index].length,
                offset: frame.insets.top + grid.rows[index].offset,
                index,
              })}
              extraData={selection.selected}
              // An empty collection gets the centred tile, at the same height as every other tab's.
              // A filter with no matches is not that moment: the chips stay, with a line and Show all.
              ListEmptyComponent={
                hasMedia ? (
                  <View
                    testID="gallery-no-match"
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                    }}
                  >
                    <Copy muted>No matches</Copy>
                    <Action
                      kind="text"
                      onPress={() => {
                        stopSearch();
                        changeFilter('All');
                      }}
                    >
                      Show all
                    </Action>
                  </View>
                ) : (
                  <EmptyState align="center" icon={Images} title="No media yet">
                    Your saved results will appear here.
                  </EmptyState>
                )
              }
              renderItem={renderRow}
            />
          )}
        </View>
      </View>
      {selection.active && (
        <GalleryActions actions={selectionActions} selected={selection.selected} bottomInset={bottomInset} />
      )}
      <MediaViewer
        items={viewerItems}
        initialIndex={previewId === null ? 0 : Math.max(ids.indexOf(previewId), 0)}
        visible={previewId !== null}
        onClose={closePreview}
        getOriginRect={getOriginRect}
        onImagePresented={coverOrigin}
        onIndexChange={viewerSelected}
        onDelete={deleteOne}
      />
    </FloatingBarPage>
  );
}
