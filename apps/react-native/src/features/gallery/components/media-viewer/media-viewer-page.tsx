import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { View } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import {
  fitContainer,
  ResumableZoom,
  type CommonZoomState,
  type ResumableZoomRefType,
} from 'react-native-zoom-toolkit';

import type { Clip } from './video-playback';
import { knownAspect, rememberAspect } from './media-aspect';

const MAX_SCALE = 5;
const DOUBLE_TAP_SCALE = 2;
/** Below this the image counts as unzoomed; spring overshoot settles around 1. */
const ZOOMED_SCALE = 1.01;

interface ImagePageProps {
  uri: string;
  assetId?: string;
  width: number;
  height: number;
  active: boolean;
  area?: { width: number; height: number };
  onAspect?: (uri: string, assetId: string | undefined, value: number) => void;
  onTap: () => void;
  onZoomChange: (zoomedUri?: string) => void;
  /** The image has been drawn; the viewer's opening hands over to this page then. */
  onDisplay?: (uri: string, assetId?: string) => void;
  onError?: (uri: string, assetId?: string) => void;
}

/**
 * Pinch zoom comes from react-native-zoom-toolkit. Its pan stays
 * off until the image is zoomed, so at rest a horizontal drag belongs to the
 * pager and swipes to the next item; once zoomed the pager is locked by the
 * viewer and the same drag pans the image instead.
 */
export const ImagePage = memo(function ImagePage({
  uri,
  assetId,
  width,
  height,
  active,
  area,
  onAspect,
  onTap,
  onZoomChange,
  onDisplay,
  onError,
}: ImagePageProps) {
  const ref = useRef<ResumableZoomRefType>(null);
  const reduced = useMotionReduced();
  const [aspectRatio, setAspectRatio] = useState(() => knownAspect(uri, assetId));
  const [drawn, setDrawn] = useState<{ uri: string; assetId?: string }>();
  const [zoomed, setZoomed] = useState(false);
  const zoomedValue = useSharedValue(false);

  // A neighbour can decode before it becomes current. Report it when it
  // becomes active, even if Expo Image doesn't emit a second display event.
  useEffect(() => {
    if (active && drawn?.uri === uri && drawn.assetId === assetId) onDisplay?.(uri, assetId);
  }, [active, assetId, drawn, onDisplay, uri]);

  useEffect(() => {
    if (active && aspectRatio) onAspect?.(uri, assetId, aspectRatio);
  }, [active, aspectRatio, assetId, onAspect, uri]);

  // Leaving a page resets it, so swiping back finds the whole image again.
  useEffect(() => {
    if (!active) ref.current?.reset(false);
  }, [active]);

  useEffect(() => {
    if (active) onZoomChange(zoomed ? uri : undefined);
  }, [active, uri, zoomed, onZoomChange]);

  // The toolkit couples double-tap to maximum zoom. Keep the full pinch
  // range while using a predictable 2× step around the user's tap.
  const toggleZoom = useCallback(
    (x: number, y: number) => {
      const zoom = ref.current;
      if (!zoom) return;
      if (zoom.getState().scale > ZOOMED_SCALE) zoom.reset(!reduced);
      else
        zoom.setTransformState(
          {
            scale: DOUBLE_TAP_SCALE,
            translateX: (width / 2 - x) * (DOUBLE_TAP_SCALE - 1),
            translateY: (height / 2 - y) * (DOUBLE_TAP_SCALE - 1),
          },
          !reduced,
        );
    },
    [height, reduced, width],
  );
  const tapIfUnzoomed = useCallback(() => {
    const zoom = ref.current;
    if (zoom && zoom.getState().scale <= ZOOMED_SCALE) onTap();
  }, [onTap]);
  const taps = useImageTaps(active, toggleZoom, tapIfUnzoomed);

  const onUpdate = (state: CommonZoomState<number>) => {
    'worklet';
    const next = state.scale > ZOOMED_SCALE;
    if (next === zoomedValue.value) return;
    zoomedValue.value = next;
    scheduleOnRN(setZoomed, next);
  };

  // Zoom bounds are computed from the child's size, so it must be the fitted
  // image rather than the whole page with letterboxing around it.
  const frame = area ?? { width, height };
  const size = aspectRatio ? fitContainer(aspectRatio, frame) : frame;

  return (
    <GestureDetector gesture={taps}>
      <View style={{ width, height }} collapsable={false}>
        <ResumableZoom
          ref={ref}
          maxScale={MAX_SCALE}
          extendGestures
          panEnabled={zoomed}
          tapsEnabled={false}
          onUpdate={onUpdate}
        >
          <Image
            source={{ uri }}
            style={size}
            contentFit="contain"
            cachePolicy="memory-disk"
            accessibilityIgnoresInvertColors
            onError={() => onError?.(uri, assetId)}
            onDisplay={() =>
              setDrawn((prev) => (prev?.uri === uri && prev.assetId === assetId ? prev : { uri, assetId }))
            }
            onLoad={(event) => {
              const { width: w, height: h } = event.source;
              rememberAspect(uri, w, h, assetId);
              if (w > 0 && h > 0) setAspectRatio(w / h);
            }}
          />
        </ResumableZoom>
      </View>
    </GestureDetector>
  );
});

// Native gesture state changes, including yielding to a pinch, run on the UI thread.
// Only completed single-finger actions cross to the zoom control on the JS thread.
function useImageTaps(active: boolean, toggleZoom: (x: number, y: number) => void, tapIfUnzoomed: () => void) {
  return useMemo(() => {
    const tap = () =>
      Gesture.Tap()
        .enabled(active)
        .maxDuration(250)
        .onTouchesDown((event, manager) => {
          'worklet';
          if (event.numberOfTouches > 1) manager.fail();
        });
    const twice = tap()
      .numberOfTaps(2)
      .onEnd((event, success) => {
        'worklet';
        if (success) scheduleOnRN(toggleZoom, event.x, event.y);
      });
    const once = tap()
      .numberOfTaps(1)
      .onEnd((_event, success) => {
        'worklet';
        if (success) scheduleOnRN(tapIfUnzoomed);
      });
    return Gesture.Exclusive(twice, once);
  }, [active, toggleZoom, tapIfUnzoomed]);
}

interface VideoPageProps {
  uri: string;
  width: number;
  height: number;
  active: boolean;
  id: string;
  attach: (clip: Clip) => () => void;
  /** Keep the actual picture clear of both transport and file actions. */
  insetSide?: number;
  insetTop: number;
  insetBottom: number;
}

/** A neighbouring page can decode without ever requesting playback. */
export const VideoPage = memo(function VideoPage({
  id,
  attach,
  uri,
  width,
  height,
  active,
  insetSide,
  insetTop,
  insetBottom,
}: VideoPageProps) {
  const player = useVideoPlayer(uri, (video) => {
    video.loop = false;
    video.timeUpdateEventInterval = 0.15;
  });

  useLayoutEffect(() => {
    if (!active) return;
    let live = true;
    const remove = attach({ id, uri, player, live: () => live });
    return () => {
      live = false;
      player.pause();
      remove();
    };
  }, [active, id, uri, player, attach]);

  return (
    <View style={{ width, height, paddingHorizontal: insetSide, paddingTop: insetTop, paddingBottom: insetBottom }}>
      <VideoView
        player={player}
        style={{ flex: 1 }}
        contentFit="contain"
        nativeControls={false}
        surfaceType="textureView"
        // A second fullscreen player stacked on a fullscreen viewer is a dead end.
        fullscreenOptions={{ enable: false }}
      />
    </View>
  );
});
