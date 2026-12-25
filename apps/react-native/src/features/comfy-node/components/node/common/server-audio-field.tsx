import { useFileIssue } from './file-issue';
import { Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { MediaFileRow } from './media-file-row';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { AudioLines, Pause, Play } from '@/constants/icons';
import {
  AudioPlayback,
  createAudioPlayback,
  forgetAudioDuration,
  peekAudioDuration,
  probeAudioDuration,
  subscribeAudioDurations,
} from '@/features/comfy-node/services/audio-preview';
import { audioPlayableOn, audioProgress, audioTimeLabel } from '@/features/comfy-node/utils/input-audio';
import { inputFileUrl, videoFieldState } from '@/features/comfy-node/utils/input-video';
import { useMediaTarget, type MediaTarget } from './use-media-target';
import { useMediaEndpoints } from './use-media-endpoints';
import { Node } from '@/features/workflow/types';
import { NodeSchema } from '@/services/node-schema';
import { showToast } from '@/utils/toast';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Platform, View } from 'react-native';
import { UploadSheet } from './upload-sheet';
import { useInputUpload } from './input-upload';
import { MediaSource, MediaSourceSheet, MediaSourceSheetRef } from './media-source-sheet';
import { ServerImagePicker } from './server-image-picker';
import SubItem from './sub-item';

interface ServerAudioFieldProps {
  node: Node;
  serverId: string;
  workflowId: string;
  schema: NodeSchema | null;
  /** Combo input holding the filename, e.g. `audio`. */
  inputKey: string;
  title: string;
  onChange: (filename: string) => void;
}

function useAudioDuration(uri: string | undefined) {
  const read = useCallback(() => (uri ? peekAudioDuration(uri) : undefined), [uri]);
  const duration = useSyncExternalStore(subscribeAudioDurations, read, read);
  useEffect(() => {
    if (uri && duration === undefined) void probeAudioDuration(uri);
  }, [uri, duration]);
  return duration;
}

/**
 * The input file of an audio loader (core Load Audio), laid out like the
 * video loaders' field: a panel that plays the file, the name with Replace
 * under it, the source sheet (Files or a file already on the server), upload
 * progress with cancel, and the missing-file state.
 *
 * Tapping the panel plays or pauses. The player exists only from the first
 * play until the file changes or the node leaves the screen, and one file
 * plays at a time. The length is read up front by a player that loads the
 * header and is released at once. Files go up through `/upload/image`, as
 * ComfyUI's own audio upload does.
 */
export default function ServerAudioField({
  node,
  serverId,
  workflowId,
  schema,
  inputKey,
  title,
  onChange,
}: ServerAudioFieldProps) {
  const c = useDesign();
  const target = useMediaTarget(serverId, workflowId, node, inputKey);
  const endpoints = useMediaEndpoints(target.connection);
  const viewBase = endpoints?.view;
  const token = endpoints?.connection.token;
  // The picked file plays straight from the device right after an upload.
  const [local, setLocal] = useState<{ field: MediaTarget['field']; filename: string; uri: string } | null>(null);
  const [isServerPickerVisible, setIsServerPickerVisible] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState<number | null>(null);
  const playbackRef = useRef<AudioPlayback | null>(null);
  const sourceSheetRef = useRef<MediaSourceSheetRef>(null);
  const fileIssue = useFileIssue(target.current, () => sourceSheetRef.current?.present());
  const serverPickerRef = useRef<BottomSheetModal>(null);
  const transfer = useInputUpload(target, (name, file) => {
    // An upload overwrites a same-named file; its length may have changed.
    if (viewBase) forgetAudioDuration(inputFileUrl(viewBase, name, token));
    setLocal({ field: target.field, filename: name, uri: file.uri });
    onChange(name);
  });
  const { progress, upload } = transfer;

  const value = node.inputs[inputKey];
  const spec = schema?.inputs[inputKey];
  // Load Audio's combo is `input/` filtered by content type, as for videos.
  const state = videoFieldState(value, spec?.kind === 'combo' ? spec.options : undefined, progress);
  const filename = state.kind === 'empty' ? undefined : state.filename;
  const hasFile = state.kind === 'selected' || (state.kind === 'uploading' && !!filename);
  const playable = !!filename && audioPlayableOn(filename, Platform.OS);
  const serverUri = viewBase && filename ? inputFileUrl(viewBase, filename, token) : undefined;
  const mediaUri = local?.field === target.field && local.filename === filename ? local.uri : serverUri;
  const duration = useAudioDuration(hasFile && playable ? mediaUri : undefined);

  // A new file, or leaving the screen, ends playback of the old one.
  useEffect(
    () => () => {
      playbackRef.current?.release();
      playbackRef.current = null;
      setPlaying(false);
      setPosition(null);
    },
    [mediaUri],
  );

  useEffect(() => {
    if (progress !== null) sourceSheetRef.current?.dismiss();
  }, [progress]);

  const togglePlayback = () => {
    if (!mediaUri || !target.current()) return;
    if (!playbackRef.current) {
      const playback = createAudioPlayback(mediaUri, {
        onTime: (value) => {
          if (playbackRef.current === playback) setPosition(value);
        },
        onPlaying: (value) => {
          if (playbackRef.current === playback) setPlaying(value);
        },
        onEnd: () => {
          if (playbackRef.current === playback) setPlaying(false);
        },
        onError: () => {
          if (playbackRef.current !== playback) return;
          playback.release();
          playbackRef.current = null;
          setPlaying(false);
          setPosition(null);
          showToast.error('Could not play this file', undefined);
        },
      });
      playbackRef.current = playback;
    }
    if (playing) playbackRef.current.pause();
    else playbackRef.current.play();
  };

  const pickFromFiles = async () => {
    const result = await DocumentPicker.getDocumentAsync({ type: ['audio/*'], copyToCacheDirectory: true });
    const asset = result.canceled ? undefined : result.assets?.[0];
    if (!asset) return;
    await upload({ uri: asset.uri, name: asset.name, mimeType: asset.mimeType ?? undefined });
  };

  const openSourceSheet = () => {
    if (progress === null) sourceSheetRef.current?.present();
  };

  const handleSourcePick = (source: MediaSource) => {
    if (progress !== null || !target.current()) return;
    if (source === 'files') void pickFromFiles().catch(() => fileIssue.show());
    else if (source === 'server') setIsServerPickerVisible(true);
  };

  const handlePanelPress = () => {
    if (state.kind === 'selected' && playable && mediaUri) togglePlayback();
    else if (state.kind !== 'selected') openSourceSheet();
  };

  const handleCloseServerPicker = useCallback(() => setIsServerPickerVisible(false), []);

  if (Array.isArray(value)) {
    // SubItem replaces its children with the "linked to other nodes" note.
    return (
      <SubItem title={title} node={node} dependencies={[inputKey]}>
        <View />
      </SubItem>
    );
  }

  const canPlay = state.kind === 'selected' && playable;
  const time = audioTimeLabel(position, duration);
  const fraction = audioProgress(position, duration);

  return (
    <SubItem choice title={title}>
      <MediaFileRow
        kind="audio"
        value={filename}
        title={title}
        icon={AudioLines}
        missing={state.kind === 'missing'}
        playing={playing}
        onOpen={canPlay ? handlePanelPress : undefined}
        onChoose={openSourceSheet}
        onClear={() => {
          if (!target.current()) return;
          setLocal(null);
          onChange('');
        }}
        player={
          playable ? (
            <View style={{ gap: t.node.labelGap, marginTop: t.node.inlineGap }}>
              <View className="h-1 w-full overflow-hidden rounded-full" style={{ backgroundColor: c.line }}>
                <View className="bg-action h-full rounded-full" style={{ width: `${fraction * 100}%` }} />
              </View>
              <Copy size="metadata" muted numberOfLines={1}>
                {time || ' '}
              </Copy>
            </View>
          ) : (
            <Copy muted size="metadata">
              Preview unavailable
            </Copy>
          )
        }
      >
        {canPlay ? (
          playing ? (
            <Pause color={c.ink} size={t.icon.large} strokeWidth={iconStroke(t.icon.large)} />
          ) : (
            <Play color={c.ink} size={t.icon.large} strokeWidth={iconStroke(t.icon.large)} />
          )
        ) : (
          <StateIcon icon={AudioLines} />
        )}
      </MediaFileRow>
      <UploadSheet state={transfer} kind="audio" icon={AudioLines} />
      {fileIssue.dialog}
      <MediaSourceSheet
        ref={sourceSheetRef}
        title="Choose audio"
        media="audio"
        uploads={['files']}
        onPick={handleSourcePick}
      />

      <ServerImagePicker
        ref={serverPickerRef}
        media="audio"
        serverId={serverId}
        classType={node.class_type}
        inputName={inputKey}
        value={typeof value === 'string' ? value : ''}
        isVisible={isServerPickerVisible}
        onClose={handleCloseServerPicker}
        onSelect={(name) => {
          if (!target.current()) return;
          setLocal(null);
          onChange(name);
        }}
      />
    </SubItem>
  );
}
