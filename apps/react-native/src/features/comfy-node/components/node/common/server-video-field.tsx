import { useFileIssue } from './file-issue';
import { Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { MediaFileRow } from './media-file-row';
import { VStack } from '@/components/ui/vstack';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Film, Play } from '@/constants/icons';
import {
  VideoSource,
  describeVideo,
  formatDuration,
  inputFileUrl,
  parseVideoInfo,
  previewKindFor,
  readLoadParams,
  videoFieldState,
  videoInfoUrl,
} from '@/features/comfy-node/utils/input-video';
import { MediaViewer } from '@/features/gallery/components/media-viewer';
import { VideoFrame } from '@/features/gallery/components/media-tile';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import { forgetVideoStill } from '@/features/gallery/services/video-thumbnails';
import { useMediaTarget, type MediaTarget } from './use-media-target';
import { useMediaEndpoints } from './use-media-endpoints';
import { type MediaScope } from './use-media-endpoints';
import { connectionIsCurrent, type ServerConnection } from '@/hooks/use-server-connection';
import { Node } from '@/features/workflow/types';
import { fetchWithAuth } from '@/services/network';
import { NodeSchema } from '@/services/node-schema';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { UploadSheet } from './upload-sheet';
import { useInputUpload } from './input-upload';
import { MediaSource, MediaSourceSheet, MediaSourceSheetRef } from './media-source-sheet';
import { ServerImagePicker } from './server-image-picker';
import SubItem from './sub-item';

interface ServerVideoFieldProps {
  node: Node;
  serverId: string;
  workflowId: string;
  schema: NodeSchema | null;
  /** Combo input holding the filename, e.g. `video`. */
  inputKey: string;
  title: string;
  onChange: (filename: string) => void;
  /**
   * The option that means "no video" (MiniMax's Load Video (optional) has
   * `none`): shown as the empty tile, left out of the server picker, and what
   * clearing writes. Defaults to ''.
   */
  emptyValue?: string;
}

/** Answers per file, so a node scrolled back into view doesn't ask again. */
const videoInfoCache = new WeakMap<MediaScope, Map<string, VideoSource | null>>();

function useVideoInfo(
  url: string | undefined,
  connection: ServerConnection | undefined,
  scope: MediaScope | undefined,
  revision: number,
) {
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    if (!url || !connection || !scope || !connectionIsCurrent(connection)) return;
    const cache = videoInfoCache.get(scope) ?? new Map<string, VideoSource | null>();
    if (cache.has(url)) return;
    videoInfoCache.set(scope, cache);
    const controller = new AbortController();
    fetchWithAuth(url, connection.token, { signal: controller.signal })
      .then((response) => (response.status === 200 ? response.json() : null))
      .then(parseVideoInfo, () => null)
      .then((parsed) => {
        if (controller.signal.aborted || !connectionIsCurrent(connection)) return;
        cache.set(url, parsed);
        rerender();
      });
    return () => controller.abort();
  }, [url, connection, scope, revision]);
  return url && scope ? (videoInfoCache.get(scope)?.get(url) ?? null) : null;
}

/**
 * The input file of a video loader (VHS, core Load Video), laid out like Load Image's: a
 * 160-point tile, the source sheet, upload progress with cancel, and the
 * missing-file state.
 *
 * On a video a tap means "play it", so the tile previews: it opens the shared
 * full-screen viewer (native controls, no player held in the node list).
 * Changing the file is its own control, Replace, beside the name under the
 * tile; with nothing to play (no file, or a missing one) the tile's tap goes
 * straight to the source sheet instead.
 *
 * The poster is the gallery's cached still frame, made from the file streamed
 * off `/view`; just after an upload it is made from the local copy instead.
 * Videos are sent as-is through `/upload/image`, which stores any file in
 * `input/` (VHS's own upload button uses it the same way).
 */
export default function ServerVideoField({
  node,
  serverId,
  workflowId,
  schema,
  inputKey,
  title,
  onChange,
  emptyValue = '',
}: ServerVideoFieldProps) {
  const c = useDesign();
  const reduceMotion = useMotionReduced();
  const target = useMediaTarget(serverId, workflowId, node, inputKey);
  const endpoints = useMediaEndpoints(target.connection, true);
  // The picked file stands in for the server copy right after an upload: a
  // poster from local bytes is instant, and playback needs no round trip.
  const [local, setLocal] = useState<{ field: MediaTarget['field']; filename: string; uri: string } | null>(null);
  const [revision, setRevision] = useState(0);
  const [viewing, setViewing] = useState<MediaTarget['current']>();
  const [isServerPickerVisible, setIsServerPickerVisible] = useState(false);
  const transfer = useInputUpload(target, (name, video) => {
    // An upload overwrites a same-named file, so whatever was cached for
    // that name now describes the old bytes.
    if (endpoints) {
      forgetVideoStill(endpoints.scope.key + ':' + inputFileUrl(endpoints.view, name));
      videoInfoCache.get(endpoints.scope)?.delete(videoInfoUrl(endpoints.query, name));
    }
    setLocal({ field: target.field, filename: name, uri: video.uri });
    setRevision((current) => current + 1);
    onChange(name);
  });
  const { progress, upload } = transfer;
  const sourceSheetRef = useRef<MediaSourceSheetRef>(null);
  const fileIssue = useFileIssue(target.current, () => sourceSheetRef.current?.present());
  const serverPickerRef = useRef<BottomSheetModal>(null);

  const value = node.inputs[inputKey];
  const spec = schema?.inputs[inputKey];
  const state = videoFieldState(
    value === emptyValue ? '' : value,
    spec?.kind === 'combo' ? spec.options : undefined,
    progress,
  );
  const filename = state.kind === 'empty' ? undefined : state.filename;
  const playable = state.kind === 'selected' || (state.kind === 'uploading' && !!filename);
  const previewKind = filename ? previewKindFor(filename, Platform.OS) : 'none';
  const serverUri =
    endpoints && filename ? inputFileUrl(endpoints.view, filename, endpoints.connection.token) : undefined;
  const mediaUri = local?.field === target.field && local.filename === filename ? local.uri : serverUri;
  const wantsStill = playable && previewKind === 'video';
  const stillKey =
    wantsStill && endpoints && filename && mediaUri === serverUri
      ? endpoints.scope.key + ':' + inputFileUrl(endpoints.view, filename)
      : undefined;
  const still = useVideoStill(wantsStill ? mediaUri : undefined, stillKey);
  const info = useVideoInfo(
    playable && endpoints && filename ? videoInfoUrl(endpoints.query, filename) : undefined,
    endpoints?.connection,
    endpoints?.scope,
    revision,
  );

  useEffect(() => {
    if (progress !== null) sourceSheetRef.current?.dismiss();
  }, [progress]);

  const pickFromLibrary = async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!target.current()) return;
    if (!permission.granted) {
      fileIssue.show('Photo access is off. Choose a file instead or allow access in Settings.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['videos'],
      allowsEditing: false,
      shouldDownloadFromNetwork: true,
    });
    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset) return;
    await upload({
      uri: asset.uri,
      name: asset.fileName || asset.uri.split('/').pop() || 'video.mp4',
      mimeType: asset.mimeType,
    });
  };

  const pickFromFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: ['video/*'], copyToCacheDirectory: true });
    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset) return;
    await upload({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? undefined });
  };

  const openSourceSheet = () => {
    if (progress === null) sourceSheetRef.current?.present();
  };

  const handleSourcePick = (source: MediaSource) => {
    if (progress !== null || !target.current()) return;
    if (source === 'library') void pickFromLibrary().catch(() => fileIssue.show());
    else if (source === 'files') void pickFromFiles().catch(() => fileIssue.show());
    else if (source === 'server') setIsServerPickerVisible(true);
  };

  const handleTilePress = () => {
    if (!target.current()) return;
    if (state.kind === 'selected' && previewKind !== 'none' && mediaUri) setViewing(() => target.current);
    else openSourceSheet();
  };

  const handleCloseServerPicker = useCallback(() => setIsServerPickerVisible(false), []);
  const handleCloseViewer = useCallback(() => setViewing(undefined), []);

  if (Array.isArray(value)) {
    // SubItem replaces its children with the "linked to other nodes" note.
    return (
      <SubItem title={title} node={node} dependencies={[inputKey]}>
        <View />
      </SubItem>
    );
  }

  const params = readLoadParams(node.inputs);
  const fill = { width: '100%', height: '100%', borderRadius: t.radius.panel } as const;

  const renderPoster = () => {
    if (previewKind === 'none') {
      return (
        <VStack space="sm" className="px-4 h-full w-full items-center justify-center">
          <StateIcon icon={Film} />
          <Copy size="metadata" muted className="text-center">
            No preview for this format on {Platform.OS === 'ios' ? 'iOS' : 'this device'}
          </Copy>
        </VStack>
      );
    }
    const source = previewKind === 'image' ? mediaUri : still;
    if (previewKind === 'video' && still === null && mediaUri) {
      // The web makes no stills, and a `<video>` shows its own first frame.
      return Platform.OS === 'web' ? (
        <View style={[fill, { overflow: 'hidden' }]}>
          <VideoFrame uri={mediaUri} contentFit="cover" />
        </View>
      ) : (
        <VStack space="sm" className="h-full w-full items-center justify-center">
          <StateIcon icon={Film} />
        </VStack>
      );
    }
    return source ? (
      <Image
        source={{ uri: source }}
        style={fill}
        contentFit="cover"
        transition={reduceMotion ? 0 : t.motion.base}
        cachePolicy="memory-disk"
      />
    ) : null;
  };

  return (
    <SubItem choice title={title}>
      <MediaFileRow
        kind="video"
        title={title}
        value={filename}
        icon={Film}
        onOpen={state.kind === 'selected' && previewKind !== 'none' ? handleTilePress : undefined}
        onChoose={openSourceSheet}
        onClear={() => {
          if (!target.current()) return;
          setLocal(null);
          onChange(emptyValue);
        }}
        missing={state.kind === 'missing'}
        hint={
          info ? (
            <Copy size="metadata" muted accessibilityLabel={describeVideo(info, params)}>
              {formatDuration(info.duration)}
            </Copy>
          ) : null
        }
        badge={
          previewKind === 'video' ? (
            <View
              pointerEvents="none"
              className="bg-media/50 absolute items-center justify-center rounded-full"
              style={{ width: t.height.touch, height: t.height.touch }}
            >
              <Play size={t.icon.large} color={c.onMedia} fill={c.onMedia} strokeWidth={iconStroke(t.icon.large)} />
            </View>
          ) : null
        }
      >
        {playable && renderPoster()}
      </MediaFileRow>
      <UploadSheet state={transfer} kind="video" icon={Film} />
      {fileIssue.dialog}
      <MediaSourceSheet
        ref={sourceSheetRef}
        title="Choose video"
        media="video"
        onGallery={upload}
        uploads={['library', 'files']}
        onPick={handleSourcePick}
      />

      <ServerImagePicker
        ref={serverPickerRef}
        media="video"
        serverId={serverId}
        classType={node.class_type}
        inputName={inputKey}
        value={typeof value === 'string' ? value : ''}
        emptyValue={emptyValue}
        isVisible={isServerPickerVisible}
        onClose={handleCloseServerPicker}
        onSelect={(name) => {
          if (!target.current()) return;
          setLocal(null);
          onChange(name);
        }}
      />

      {viewing === target.current && mediaUri ? (
        <MediaViewer
          items={[{ uri: mediaUri, kind: previewKind === 'image' ? 'image' : 'video' }]}
          initialIndex={0}
          visible
          onClose={handleCloseViewer}
          viewOnly
        />
      ) : null}
    </SubItem>
  );
}
