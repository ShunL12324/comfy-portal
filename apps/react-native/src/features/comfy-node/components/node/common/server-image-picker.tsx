import { useNodeForm } from './node-form';
import { displayedParameter } from '@/features/workflow/utils/run-nodes';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { SearchableBottomSheet } from '@/components/common/selectors/bottom-sheet';
import { designTokens as t } from '@/constants/design-tokens';
import { SelectorOption } from '@/components/common/selectors/types';
import { View as Box } from '@/components/ui/view';
import { Icon } from '@/components/ui/icon';
import { Pressable } from '@/components/ui/pressable';
import { Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { SheetLoading } from '@/components/ui/design-system/sheet-content';
import { VStack } from '@/components/ui/vstack';
import { inputFileUrl, inputFileVersion, inputStillKey, previewKindFor } from '@/features/comfy-node/utils/input-video';
import { VisibleRows, createVisibleRows } from '@/features/comfy-node/utils/visible-rows';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import { useNodeSchemaResult } from '@/hooks/use-node-schema';
import { connectionIsCurrent, useServerConnection } from '@/hooks/use-server-connection';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { useMediaEndpoints } from './use-media-endpoints';
import { fetchWithAuth } from '@/services/network';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import { Image } from 'expo-image';
import { Check, Film, ImageOff, type PortalIcon } from '@/constants/icons';
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { Platform, ViewToken } from 'react-native';

interface ServerImagePickerProps {
  serverId: string;
  /** Node class the input belongs to, e.g. `LoadImage`. */
  classType: string;
  /** Combo input holding the filename, e.g. `image`. */
  inputName: string;
  /** Currently selected filename, so it can be marked in the grid. */
  value: string;
  /** An option that means "no file" (MiniMax's optional loaders' `none`), left out of the grid. */
  emptyValue?: string;
  isVisible: boolean;
  onClose: () => void;
  onSelect: (filename: string) => void;
  /**
   * Videos get a poster frame, made only for the tiles on screen (see
   * `VideoPreview`); audio files have nothing to show, so they are listed by name.
   */
  media?: 'image' | 'video' | 'audio';
}

/** `/view?preview=`: re-encoded server-side by PIL, so stills and GIFs only. */
function previewUrl(viewBase: string, filename: string, token: string | undefined): string {
  const params = new URLSearchParams({ filename, type: 'input', subfolder: '', preview: 'webp;70' });
  if (token) params.append('token', token);
  return `${viewBase}?${params.toString()}`;
}

function TileGlyph({ icon }: { icon: PortalIcon }) {
  const c = useDesign();
  return (
    <Box className="h-full w-full items-center justify-center" style={{ backgroundColor: c.well }}>
      <StateIcon icon={icon} size={t.icon.control} />
    </Box>
  );
}

function ImagePreview({ uri, label, fallback = ImageOff }: { uri?: string; label: string; fallback?: PortalIcon }) {
  const reduced = useMotionReduced();
  const [failedImage, setFailedImage] = useState<string>();
  if (!uri || failedImage === uri) return <TileGlyph icon={fallback} />;
  return (
    <Image
      source={{ uri }}
      alt={label}
      style={{ height: '100%', width: '100%' }}
      contentFit="cover"
      cachePolicy="memory-disk"
      transition={reduced ? 0 : t.motion.base}
      onError={() => setFailedImage(uri)}
    />
  );
}

/** Server file versions (`HEAD /view`) for the open sheet; cleared each time it opens or refreshes. */
type FileVersions = Map<string, string | null>;

/**
 * The version of an input file (size and modification time), asked with a
 * `HEAD` so no bytes are sent. `undefined` until it answers; `null` when the
 * server sends neither header. Refused requests never permit a still. Abandoned when the row
 * leaves the screen.
 */
function useFileVersion(url: string | undefined, token: string | undefined, fileVersions: FileVersions) {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!url || fileVersions.has(url)) return;
    const controller = new AbortController();
    fetchWithAuth(url, token, { method: 'HEAD', signal: controller.signal })
      .then(
        (response) => (response.ok ? inputFileVersion(response.headers) : undefined),
        // Aborted or offline: asked again the next time the row shows.
        () => undefined,
      )
      .then((version) => {
        if (version === undefined || controller.signal.aborted) return;
        fileVersions.set(url, version);
        rerender();
      });
    return () => controller.abort();
  }, [url, token, fileVersions]);
  return url && fileVersions.has(url) ? fileVersions.get(url) : undefined;
}

interface VideoPreviewProps {
  viewBase: string;
  filename: string;
  token: string | undefined;
  rows: VisibleRows;
  versions: FileVersions;
  scope: string;
}

/**
 * A server video's tile: its first frame, made by the gallery's still service
 * from the file on `/view`. The player asks for byte ranges, so only the
 * header and the first keyframe come over, not the whole file. Only a tile on
 * screen asks (one `HEAD` for the file's version, then its turn in the still
 * queue, two at a time), and a tile that leaves the screen before its turn
 * gives the request up. Stills are cached on disk under URL + size + mtime:
 * an overwritten file gets a new one, and a reopened sheet shows the old ones
 * at once.
 *
 * VHS's `/vhs/viewvideo` can cut a single frame server-side, but answers with
 * VP9 WebM, which iOS cannot decode; `/view`'s `preview` only reads stills.
 * GIFs are stills to `/view`, so they take the image route. Formats this
 * device cannot play, and the web (no still cache), show the video glyph.
 */
function VideoPreview({ viewBase, filename, token, rows, versions, scope }: VideoPreviewProps) {
  const kind = previewKindFor(filename, Platform.OS);
  const onScreen = useSyncExternalStore(
    rows.subscribe,
    () => rows.has(filename),
    () => false,
  );
  const wantsStill = kind === 'video' && Platform.OS !== 'web';
  const version = useFileVersion(
    wantsStill && onScreen ? inputFileUrl(viewBase, filename) : undefined,
    token,
    versions,
  );
  const key = version === undefined ? undefined : scope + ':' + inputStillKey(viewBase, filename, version);
  // Asked for only on screen; once made, a still stays shown off screen too.
  const still = useVideoStill(key && onScreen ? inputFileUrl(viewBase, filename, token) : undefined, key);
  if (kind === 'image')
    return <ImagePreview uri={previewUrl(viewBase, filename, token)} label={filename} fallback={Film} />;
  return typeof still === 'string' ? (
    <ImagePreview uri={still} label={filename} fallback={Film} />
  ) : (
    <TileGlyph icon={Film} />
  );
}

/** On screen once a tenth of it shows for a moment, so a fling past doesn't count. */
const NO_FILES: string[] = [];
const VIEWABILITY = { itemVisiblePercentThreshold: 10, minimumViewTime: 150 };

const NOUNS = { image: 'images', video: 'videos', audio: 'audio files' } as const;
const TITLES = { image: 'Server images', video: 'Server videos', audio: 'Server audio' } as const;

/**
 * Picks an image that is already in ComfyUI's `input/` directory.
 *
 * The list is the node's own combo options: `LoadImage.INPUT_TYPES` builds them
 * by listing `input/` and filtering to image content types, so `/object_info/
 * LoadImage` is an exact, always-current inventory of what the node will accept
 * — including files put there by other clients, or ones this app uploaded on a
 * previous run. Without this the only way to fill the input is to upload again,
 * which re-sends an image the server already has.
 *
 * Thumbnails go through `/view`'s `preview` parameter, which re-encodes
 * server-side: a 2.6 MB source comes back as a ~40 KB webp. Video loaders
 * (VHS, core Load Video) build their combo the same way, so the same sheet
 * lists videos, in the same tiles, with poster frames (see `VideoPreview`).
 */
export const ServerImagePicker = forwardRef<BottomSheetModal, ServerImagePickerProps>(function ServerImagePicker(
  { serverId, classType, inputName, value, emptyValue, isVisible, onClose, onSelect, media = 'image' },
  ref,
) {
  const noun = NOUNS[media];
  const c = useDesign();
  const opening = useNodeForm()?.connection;
  const destination = useServerConnection(isVisible ? serverId : undefined);
  const stale = isVisible && !!opening && !sameConnection(destination, opening);
  const connection = stale ? undefined : destination;
  const endpoints = useMediaEndpoints(connection);
  const viewBase = endpoints?.view;
  const token = endpoints?.connection.token;
  const { result, refresh } = useNodeSchemaResult(connection, classType);
  const spec = result?.schema?.inputs[inputName];
  const failed = !connection || !!result?.failed;
  const files = !failed && (!result || !viewBase) ? null : spec?.kind === 'combo' ? spec.options : NO_FILES;
  // HEAD responses and queued presses belong to the inventory that created the rows.
  const inventory = useMemo(() => ({ result, versions: new Map<string, string | null>() }), [result]);
  const active = useRef<typeof inventory | null>(null);
  useLayoutEffect(() => {
    active.current = inventory;
    return () => {
      active.current = null;
    };
  }, [inventory]);
  const [rows] = useState(createVisibleRows);
  // The list requires the same handler for its whole life.
  const [handleViewableItemsChanged] = useState(
    () =>
      ({ viewableItems }: { viewableItems: ViewToken<SelectorOption>[] }) =>
        rows.update(viewableItems.map((token) => token.item.value)),
  );

  const handleRefresh = useCallback(async () => {
    if (!connection || !connectionIsCurrent(connection))
      throw new Error('Server unavailable. Reconnect and try again.');
    try {
      await refresh();
    } catch {
      throw new Error('Could not refresh the file list. Check the server connection and try again.');
    }
  }, [refresh, connection]);

  const options = useMemo<SelectorOption[]>(() => {
    if (!files || !viewBase) return [];
    return files
      .filter((filename) => !emptyValue || filename !== emptyValue)
      .map((filename) => ({
        value: filename,
        label: displayedParameter(media, filename),
        image: media === 'image' ? previewUrl(viewBase, filename, token) : undefined,
      }));
  }, [files, viewBase, token, media, emptyValue]);

  // The default text row only reports the choice; the sheet closes here.
  const handleSelect = useCallback(
    (filename: string) => {
      if (active.current !== inventory || !connection || !connectionIsCurrent(connection) || !files?.includes(filename))
        return;
      active.current = null;
      onSelect(filename);
      onClose();
    },
    [inventory, connection, files, onSelect, onClose],
  );

  const renderItem = useCallback(
    (item: SelectorOption, isSelected: boolean) => (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.label}
        accessibilityState={{ selected: isSelected }}
        aria-pressed={isSelected}
        onPress={() => handleSelect(item.value)}
        className="active:opacity-pressed w-full"
      >
        <Box
          testID={`selector-option-${item.value}`}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            minHeight: t.sheet.previewHeight + t.layout.related,
            paddingVertical: t.layout.label,
            gap: t.layout.inset,
          }}
        >
          <Box
            style={{
              width: t.sheet.previewWidth,
              height: t.sheet.previewHeight,
              borderRadius: t.radius.small,
              overflow: 'hidden',
            }}
          >
            {media === 'video' && endpoints ? (
              <VideoPreview
                viewBase={endpoints.view}
                scope={endpoints.scope.key}
                filename={item.value}
                token={token}
                rows={rows}
                versions={inventory.versions}
              />
            ) : (
              <ImagePreview uri={item.image} label={item.label} />
            )}
          </Box>
          <VStack style={{ flex: 1, minWidth: 0 }}>
            <Copy size="body" style={{ fontWeight: '500' }} numberOfLines={2} ellipsizeMode="middle">
              {item.label}
            </Copy>
          </VStack>
          {isSelected && <Icon as={Check} size="sm" style={{ color: c.ink }} />}
        </Box>
      </Pressable>
    ),
    [handleSelect, c, media, endpoints, token, rows, inventory],
  );

  const emptyComponent =
    files === null ? (
      // The ring and the running verb, top-aligned where the list will appear (sheets.md §5).
      <SheetLoading label={`Reading the server’s ${noun}…`} />
    ) : (
      <VStack space="sm" className="py-8 flex-1 items-center justify-center">
        <Copy style={{ fontFamily: t.font.semibold, textAlign: 'center' }}>
          {stale ? 'Location changed' : failed ? 'Files unavailable' : 'No options available'}
        </Copy>
        <Copy muted className="text-center">
          {stale ? 'Reopen this workflow from its connection.' : 'Refresh to check again.'}
        </Copy>
      </VStack>
    );

  return (
    <SearchableBottomSheet
      ref={ref}
      isVisible={isVisible}
      onClose={onClose}
      onSelect={handleSelect}
      title={TITLES[media]}
      options={options}
      value={value}
      searchNoun={media === 'audio' ? 'server audio' : 'server ' + noun}
      showRefreshButton={!stale}
      onRefresh={handleRefresh}
      refreshScope={handleRefresh}
      renderItem={media === 'audio' ? undefined : renderItem}
      emptyComponent={emptyComponent}
      numColumns={1}
      onViewableItemsChanged={handleViewableItemsChanged}
      viewabilityConfig={VIEWABILITY}
    />
  );
});
