import { CloseButton } from '@/components/ui/design-system/close-button';
import { GlassScope } from '@/components/ui/design-system/glass';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designColors, designTokens as t } from '@/constants/design-tokens';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { ArrowLeftRight, Compare, GalleryStack } from '@/constants/icons';
import type { MediaViewerItem } from '@/features/gallery/components/media-viewer/media-viewer-utils';
import { knownAspect, rememberAspect } from '@/features/gallery/components/media-viewer/media-aspect';
import { fitRect, type Size } from '@/features/gallery/components/media-viewer/transition-geometry';
import type { ResultLabel } from '@/features/generation/utils/result-labels';
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import { useMemo, useState, type ReactNode } from 'react';
import { Modal, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

type Frames = readonly (MediaViewerItem | undefined)[];
type Pair = [MediaViewerItem, MediaViewerItem];

// Compare neighbouring saved stills in output order. Do not compare placeholders or videos.
export function comparisonPair(frames: Frames, index: number): Pair | undefined {
  const current = frames[index];
  if (current?.kind !== 'image') return;
  for (let i = index - 1; i >= 0; i--) {
    const other = frames[i];
    if (other?.kind === 'image') return [other, current];
  }
  const other = frames.slice(index + 1).find((item) => item?.kind === 'image');
  if (other) return [current, other];
}

function locate(frames: Frames, target: MediaViewerItem) {
  return frames.findIndex(
    (item) => item?.assetId === target.assetId && item?.uri === target.uri && item.kind === 'image',
  );
}

function clamp(value: number) {
  'worklet';
  return Math.min(1, Math.max(0, value));
}

interface Props {
  pair: Pair;
  frames: Frames;
  labels: (Pick<ResultLabel, 'title'> & { ordinal?: number })[];
  onClose: () => void;
  onSelect: (index: number) => void;
  renderInspection: (item: MediaViewerItem, close: () => void) => ReactNode;
}

export function ResultCompare(props: Props) {
  const mode = useDesign().paper === designColors.light.paper ? 'light' : 'dark';
  return (
    <Modal
      animationType="none"
      statusBarTranslucent
      navigationBarTranslucent
      supportedOrientations={['portrait', 'landscape']}
      onRequestClose={props.onClose}
    >
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <GestureHandlerRootView style={styles.fill}>
        <SafeAreaProvider>
          <GlassScope mode={mode}>
            <Comparison {...props} />
          </GlassScope>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function Comparison({ pair, frames, labels, onClose, onSelect, renderInspection }: Props) {
  const safe = useSafeAreaInsets();
  const c = useDesign();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const gutter = screenWidth <= 360 ? t.layout.field : t.layout.gutter;
  const [inspect, peek] = useState<MediaViewerItem>();
  const [swapped, setSwapped] = useState(false);
  const [wipe, setWipe] = useState(false);
  const [bounds, setBounds] = useState<Size>({ width: 0, height: 0 });
  const [aspect, setAspect] = useState(() => pair.map((item) => knownAspect(item.uri, item.assetId)));
  const split = useSharedValue(0.5);
  const [percent, setPercent] = useState(50);
  const a = swapped ? 1 : 0,
    b = 1 - a;
  const left = locate(frames, pair[a]),
    right = locate(frames, pair[b]);
  const valid = left >= 0 && right >= 0 && left !== right;

  // Matching dimensions do not prove matching composition. Start with two
  // complete prints. Only the user can choose an aligned wipe.
  const ratio = aspect[0] && aspect[1] && Math.abs(1 - aspect[0] / aspect[1]) < 0.002 ? aspect[0] : undefined;
  const canvas = ratio
    ? fitRect(ratio, { width: bounds.width, height: Math.max(0, bounds.height - t.height.touch - t.print.taskGap) })
    : undefined;
  const width = canvas?.width ?? 0;
  const reveal = wipe && !!canvas && width > 0;
  const distinct = valid && labels[left].title !== labels[right].title;
  const drag = useMemo(
    () =>
      Gesture.Pan()
        .minDistance(0)
        .maxPointers(1)
        .enabled(width > 0)
        .onStart((e) => {
          split.set(clamp(e.x / width));
        })
        .onUpdate((e) => {
          split.set(clamp(e.x / width));
        })
        .onFinalize(() => {
          scheduleOnRN(setPercent, Math.round(split.get() * 100));
        }),
    [width, split],
  );
  const crop = useAnimatedStyle(() => ({ width: width * split.get() }));
  const bar = useAnimatedStyle(() => ({ transform: [{ translateX: width * split.get() }] }));
  const rowHeight = Math.max(0, bounds.height - t.height.touch - t.print.taskGap);
  const halfWidth = Math.max(0, (bounds.width - t.print.rowTiny) / 2);
  const photoHeight = Math.min(rowHeight, Math.max(...aspect.map((value) => halfWidth / (value || 0.8))));
  const caption = (index: number) => {
    const label = labels[index];
    if (!label) return '';
    return distinct ? label.title : label.title + ' · ' + (label.ordinal ?? index + 1) + ' of ' + frames.length;
  };
  const change = (next: number) => {
    split.set(clamp(next));
    setPercent(Math.round(clamp(next) * 100));
  };
  const choose = (item: MediaViewerItem) => {
    const i = locate(frames, item);
    if (i >= 0) onSelect(i);
    onClose();
  };
  const preview = (side: 'left' | 'right', image: MediaViewerItem) => (
    <PressSurface
      testID={'compare-preview-' + side}
      feedback="media"
      radius={t.radius.control}
      accessibilityRole="button"
      accessibilityLabel={'View ' + caption(side === 'left' ? left : right)}
      outerStyle={styles.half}
      style={{ height: photoHeight }}
      onPress={() => peek(image)}
    >
      {photo(image === pair[0] ? 0 : 1)}
    </PressSurface>
  );
  const pickLeft = usePressTarget(
    JSON.stringify([pair[a].assetId, pair[a].uri]),
    valid ? () => choose(pair[a]) : undefined,
  );
  const pickRight = usePressTarget(
    JSON.stringify([pair[b].assetId, pair[b].uri]),
    valid ? () => choose(pair[b]) : undefined,
  );
  const photo = (which: number) => {
    const item = pair[which];
    return (
      <Image
        accessibilityIgnoresInvertColors
        source={{ uri: item.uri }}
        recyclingKey={item.assetId ?? item.uri}
        style={styles.image}
        contentFit="contain"
        onLoad={({ source }) => {
          if (!(source.width > 0 && source.height > 0)) return;
          rememberAspect(item.uri, source.width, source.height, item.assetId);
          const value = source.width / source.height;
          setAspect((old) => (old[which] === value ? old : old.map((v, i) => (i === which ? value : v))));
        }}
      />
    );
  };
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: c.paper,
        paddingTop: safe.top,
        paddingBottom: Math.max(t.layout.related, safe.bottom),
        paddingHorizontal: Math.max(safe.left, safe.right) + gutter,
      }}
    >
      <View style={[styles.row, { marginHorizontal: -t.print.rowTiny, minHeight: t.height.field }]}>
        <CloseButton bare onPress={onClose} testID="compare-close" />
        <Copy style={{ fontFamily: t.font.semibold }}>Compare</Copy>
        {valid ? (
          <Action
            kind="text"
            iconSize={t.icon.pinHeader}
            icon={ArrowLeftRight}
            label="Swap images"
            testID="compare-swap"
            onPress={() => {
              change(1 - split.get());
              setSwapped((value) => !value);
            }}
          />
        ) : (
          <View style={{ width: t.height.touch }} />
        )}
      </View>
      {!valid ? (
        <View testID="compare-unavailable" style={[styles.fill, styles.center, { gap: t.layout.related }]}>
          <GalleryStack size={t.icon.hero} color={c.muted} />
          <Copy size="section">Comparison unavailable</Copy>
          <Copy muted size="label">
            One of the saved images was removed.
          </Copy>
          <Action kind="text" testID="compare-return" onPress={onClose}>
            Back to works
          </Action>
        </View>
      ) : (
        <>
          <View
            testID="compare-area"
            style={[styles.fill, styles.center]}
            onLayout={(e) => setBounds(e.nativeEvent.layout)}
          >
            {reveal ? (
              <GestureDetector gesture={drag}>
                <View
                  testID="compare-wipe"
                  accessible
                  accessibilityRole="adjustable"
                  accessibilityLabel="Reveal left image"
                  accessibilityValue={{ min: 0, max: 100, now: percent, text: percent + '% ' + labels[left].title }}
                  accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                  onAccessibilityAction={(e) =>
                    change(split.get() + (e.nativeEvent.actionName === 'increment' ? 0.05 : -0.05))
                  }
                  style={{
                    width: canvas.width,
                    height: canvas.height,
                    overflow: 'hidden',
                    borderRadius: t.radius.control,
                  }}
                >
                  {photo(b)}
                  <Animated.View style={[styles.crop, crop]} pointerEvents="none">
                    <View style={{ width: canvas.width, height: canvas.height }}>{photo(a)}</View>
                  </Animated.View>
                  <Animated.View pointerEvents="none" style={[styles.seam, { backgroundColor: c.onMedia }, bar]}>
                    <View
                      style={[
                        styles.handle,
                        {
                          backgroundColor: c.onMedia,
                          transform: [
                            {
                              translateY: Math.max(
                                0,
                                Math.min(canvas.height * 0.15, (canvas.height - t.height.small) / 2 - t.layout.related),
                              ),
                            },
                          ],
                        },
                      ]}
                    >
                      <ArrowLeftRight size={t.icon.medium} color={c.media} />
                    </View>
                  </Animated.View>
                </View>
              </GestureDetector>
            ) : (
              <View style={[styles.row, { alignSelf: 'stretch', gap: t.print.rowTiny }]}>
                {preview('left', pair[a])}
                {preview('right', pair[b])}
              </View>
            )}
            {valid && (
              <View style={[styles.row, { alignSelf: 'stretch', marginTop: t.print.taskGap }]}>
                <View style={styles.fill}>
                  {valid && (
                    <Copy muted numberOfLines={1} size="label">
                      {caption(left)}
                    </Copy>
                  )}
                </View>
                {!!ratio && (
                  <PressSurface
                    testID="compare-toggle"
                    accessibilityRole="button"
                    style={styles.toggle}
                    accessibilityLabel={reveal ? 'Show side by side' : 'Compare with slider'}
                    onPress={() => setWipe((v) => !v)}
                  >
                    <Compare size={t.icon.large} color={c.ink} split={split} />
                    <Copy size="label">{reveal ? 'Side by side' : 'Slider'}</Copy>
                  </PressSurface>
                )}
                <View style={styles.fill}>
                  {valid && (
                    <Copy muted style={{ textAlign: 'right' }} numberOfLines={1} size="label">
                      {caption(right)}
                    </Copy>
                  )}
                </View>
              </View>
            )}
          </View>
          <View style={[styles.row, { gap: t.print.rowTiny, paddingTop: screenHeight > 530 ? t.layout.rowY : 0 }]}>
            <View style={styles.fill}>
              <PressSurface
                testID="compare-use-left"
                accessibilityRole="button"
                accessibilityLabel={'Use left · ' + caption(left)}
                radius={t.radius.pill}
                style={[styles.use, { backgroundColor: c.card }]}
                {...pickLeft}
              >
                <Copy style={{ fontFamily: t.font.medium }}>Use left</Copy>
              </PressSurface>
            </View>
            <View style={styles.fill}>
              <PressSurface
                testID="compare-use-right"
                accessibilityRole="button"
                accessibilityLabel={'Use right · ' + caption(right)}
                radius={t.radius.pill}
                style={[styles.use, { backgroundColor: c.card }]}
                {...pickRight}
              >
                <Copy style={{ fontFamily: t.font.medium }}>Use right</Copy>
              </PressSurface>
            </View>
          </View>
          {inspect && renderInspection(inspect, () => peek(undefined))}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  half: { flex: 1, minWidth: 0, overflow: 'hidden' },
  use: {
    minHeight: 50,
    paddingHorizontal: t.layout.related,
    borderRadius: t.radius.pill,
    justifyContent: 'center',
    alignItems: 'center',
  },
  toggle: { flexDirection: 'row', alignItems: 'center', minHeight: t.height.touch, gap: t.layout.label },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: t.layout.related,
    minHeight: t.height.touch,
  },
  center: { alignItems: 'center', justifyContent: 'center' },
  crop: { position: 'absolute', top: 0, bottom: 0, left: 0, overflow: 'hidden' },
  seam: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 1, alignItems: 'center', justifyContent: 'center' },
  handle: {
    borderRadius: t.radius.pill,
    height: t.height.small,
    width: t.height.small,
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: { flex: 1, alignSelf: 'stretch', borderRadius: t.radius.control },
});
