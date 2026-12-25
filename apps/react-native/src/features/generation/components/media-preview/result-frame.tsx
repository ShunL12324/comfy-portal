import { PressSurface } from '@/components/ui/design-system/press-surface';
import { useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { PlayCircle } from '@/constants/icons';
import { VideoFrame } from '@/features/gallery/components/media-tile';
import type { MediaViewerItem } from '@/features/gallery/components/media-viewer';
import { knownAspect, rememberAspect } from '@/features/gallery/components/media-viewer/media-aspect';
import { fitRect, measureInWindow, offsetRect } from '@/features/gallery/components/media-viewer/transition-geometry';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import type { ResultLabel } from '@/features/generation/utils/result-labels';
import { Image } from 'expo-image';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { useResultVisibility } from './use-result-visibility';

/** Measure the fitted photo, not the letterbox or the image that originally opened the viewer. */
export function useResultOrigin(resultsKey: string, item?: MediaViewerItem) {
  const viewport = useRef<View>(null);
  const active = useRef<{ uri: string; assetId?: string } | undefined>(undefined);
  const { uri, assetId, kind } = item ?? {};
  // Neighbours are mounted before they become current. Reanimated need not
  // reattach their native refs on selection. Bind the fixed viewport to the
  // committed page instead, invalidating in-flight reads even on A → B → A.
  useLayoutEffect(() => {
    active.current = uri && kind === 'image' ? { uri, assetId } : undefined;
    return () => {
      active.current = undefined;
    };
  }, [resultsKey, uri, assetId, kind]);
  const getOriginRect = useCallback(async (item: MediaViewerItem) => {
    const binding = active.current;
    const box = viewport.current;
    const aspect = knownAspect(item.uri, item.assetId);
    if (
      !binding ||
      !box ||
      binding.uri !== item.uri ||
      binding.assetId !== item.assetId ||
      item.kind !== 'image' ||
      !aspect
    )
      return;
    // Every page fills the same viewport. PagerView can report the page's
    // unscrolled x even after it became current. Measure its fixed parent.
    const bounds = await measureInWindow(box);
    if (!bounds || active.current !== binding || viewport.current !== box) return;
    return offsetRect(fitRect(aspect, bounds), bounds.x, bounds.y);
  }, []);
  return { viewport, getOriginRect };
}

export function ResultFrame({
  item,
  label,
  index,
  current,
  viewer,
  onOpen,
  onDisplay,
  onUnavailable,
}: {
  item: MediaViewerItem;
  label: ResultLabel;
  index: number;
  current: boolean;
  viewer?: SharedValue<number>;
  onOpen: () => void;
  onDisplay: () => void;
  onUnavailable?: () => void;
}) {
  const c = useDesign();
  const { uri, kind } = item;
  const video = kind === 'video';
  const still = useVideoStill(video ? uri : undefined);
  const source = video ? still : uri;
  const [ratio, setRatio] = useState(() => knownAspect(uri, item.assetId));
  const [size, setSize] = useState<{ width: number; height: number }>();
  const fitted = ratio && size ? fitRect(ratio, size) : undefined;
  const radius = t.print.radius;
  // Use exactly the same UI value as the moving image. This also hides
  // the pressed edge, without unmounting the measured frame or its source.
  const visibility = useResultVisibility(viewer, 'source');
  return (
    <Animated.View
      collapsable={false}
      testID={`run-frame-${index}`}
      style={[{ flex: 1, alignItems: 'center', justifyContent: 'center' }, visibility]}
      onLayout={({
        nativeEvent: {
          layout: { width, height },
        },
      }) => {
        if (width > 0 && height > 0)
          setSize((prev) => (prev?.width === width && prev.height === height ? prev : { width, height }));
      }}
    >
      <PressSurface
        feedback="media"
        testID={`run-result-${index}`}
        accessibilityRole="button"
        accessibilityLabel={`Preview ${kind} · ${label.spoken}`}
        onPress={onOpen}
        radius={radius}
        outerStyle={fitted ? { width: fitted.width, height: fitted.height } : { width: '100%', height: '100%' }}
        style={{ flex: 1 }}
      >
        <View
          style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {video && still === null && current ? (
            <VideoFrame key={item.assetId ?? uri} uri={uri} contentFit="contain" onDisplay={onDisplay} />
          ) : (
            <Image
              source={source ? { uri: source } : null}
              contentFit="contain"
              recyclingKey={item.assetId ?? uri}
              style={StyleSheet.absoluteFill}
              onDisplay={source ? onDisplay : undefined}
              onError={onUnavailable}
              onLoad={({ source: { width, height } }) => {
                if (width > 0 && height > 0) setRatio(width / height);
                if (!video) rememberAspect(uri, width, height, item.assetId);
              }}
            />
          )}
          {video && (
            <View style={[StyleSheet.absoluteFill, { justifyContent: 'center', alignItems: 'center' }]}>
              <PlayCircle size={t.icon.display} color={c.onMedia} strokeWidth={iconStroke(t.icon.display)} />
            </View>
          )}
        </View>
      </PressSurface>
    </Animated.View>
  );
}
