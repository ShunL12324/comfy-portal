import { SelectionMotion, type GridMove } from '@/components/ui/design-system/interaction-motion';
import { spoken } from '@/utils/spoken';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Check, Play } from '@/constants/icons';
import { Image, type ImageLoadEventData } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { PressSurface } from '@/components/ui/design-system/press-surface';

import { clockLabel } from './media-viewer/video-playback';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { useVideoStill, peekVideoDuration } from '../hooks/use-video-still';
import { rememberAspect } from './media-viewer/media-aspect';

/** The selected tile's outline; heavy enough to read over any image. */
const SELECTED_OUTLINE = t.gallery.outline;
/** Keep the check plate the same size in the picker and the full grid. */
const CHECK_PLATE = t.icon.medium;

/**
 * A paused player, only for a video whose still frame could not be made (on
 * web, where none are, a `<video>` element showing its first frame).
 */
export function VideoFrame({
  uri,
  contentFit = 'cover',
  onDisplay,
}: {
  uri: string;
  contentFit?: 'cover' | 'contain';
  onDisplay?: () => void;
}) {
  const player = useVideoPlayer(uri, (video) => {
    video.muted = true;
    video.pause();
  });
  return (
    <VideoView
      player={player}
      nativeControls={false}
      onFirstFrameRender={onDisplay}
      contentFit={contentFit}
      style={styles.fill}
    />
  );
}

interface MediaTileProps {
  uri: string;
  /** Identify indexed items independently of the image source in both gestures and measurements. */
  assetId?: string;
  kind: 'image' | 'video';
  /** Width of a measured cell. Pickers can leave the size to their column. */
  size?: number;
  /** Gallery and History use 4:5 prints. Pickers can use square cells. */
  height?: number;
  /** Keep the original frame measurable for return while its photo is in the viewer. */
  covered?: boolean;
  /** A stable position and provenance distinguish items for screen readers. */
  description?: string;
  move?: GridMove;
  removing?: boolean;
  disabled?: boolean;
  selecting: boolean;
  selected: boolean;
  /** On a picker sheet the outline must stand out from both the sheet and the image. */
  selectionStyle?: 'media' | 'picker';
  /** One-based attachment order. Only used by the ordered image picker. */
  pickOrder?: number;
  onPress: (key: string) => void;
  onLongPress: (key: string) => void;
  /** Hands the tile's view to the grid, so the viewer can open from and close into it. */
  onTileRef?: (key: string, view: View | null) => void;
}

/**
 * One tile of a media grid, shared by the Gallery and History. A tap
 * opens the viewer, or toggles the tile while selecting; a long-press starts
 * selecting. While selecting every tile shows a check plate, and a selected
 * tile gets an outside contour without changing the print or its measured bounds.
 *
 * Videos show a cached still (`useVideoStill`) through the same image view as
 * images, so a grid holds no players, and a tile the grid reuses for another
 * item, of either kind, keeps its native view.
 */
export const MediaTile = memo(function MediaTile({
  uri,
  assetId,
  kind,
  size,
  height,
  covered = false,
  description,
  move,
  removing,
  disabled = false,
  selecting,
  selected,
  selectionStyle = 'media',
  pickOrder,
  onPress,
  onLongPress,
  onTileRef,
}: MediaTileProps) {
  const c = useDesign();
  const picker = selectionStyle === 'picker';
  const outline = picker ? c.solid : c.ink;
  const radius = picker ? t.radius.control : t.gallery.radius;
  const checkSize = picker ? t.icon.control : t.icon.micro;
  const itemKey = assetId || uri;
  const tileRef = useCallback((view: View | null) => onTileRef?.(itemKey, view), [onTileRef, itemKey]);
  const noun = kind === 'video' ? 'video' : 'image';
  const still = useVideoStill(kind === 'video' ? uri : undefined);
  // The existing still subscription drives this read. Never mount another decoder to obtain the badge.
  const seconds = kind === 'video' && still ? peekVideoDuration(uri) : undefined;
  const target = JSON.stringify([itemKey, uri, selecting]);
  const press = usePressTarget(target, disabled ? undefined : () => onPress(itemKey));
  const hold = usePressTarget(target, disabled ? undefined : () => onLongPress(itemKey));
  const source = kind === 'video' ? still : uri;
  const onLoad = useCallback(
    (event: ImageLoadEventData) => {
      if (kind === 'image') rememberAspect(uri, event.source.width, event.source.height, assetId);
    },
    [kind, uri, assetId],
  );
  return (
    // The grid measures this view to open the viewer from the tile and close back into it.
    <View
      ref={tileRef}
      collapsable={false}
      style={
        size === undefined
          ? picker
            ? styles.photo
            : styles.cell
          : { width: size, height: height ?? size, opacity: covered ? 0 : 1 }
      }
    >
      {/* Held, the picture keeps its look and an inner edge shows round it (interaction standard, media). */}
      <PressSurface
        feedback="media"
        radius={radius}
        accessibilityRole="button"
        accessibilityLabel={spoken(
          selecting ? `${selected ? 'Deselect' : 'Select'} ${noun}` : `Preview ${noun}`,
          description,
        )}
        accessibilityValue={pickOrder ? { text: `Selection ${pickOrder}` } : undefined}
        accessibilityState={{ disabled, ...(selecting && { selected }) }}
        disabled={disabled}
        {...press}
        onTouchStart={() => {
          press.onTouchStart();
          hold.onTouchStart();
        }}
        onTouchEnd={() => {
          press.onTouchEnd();
          hold.onTouchEnd();
        }}
        onTouchCancel={() => {
          press.onTouchCancel();
          hold.onTouchCancel();
        }}
        onLongPress={hold.onPress}
        outerStyle={styles.fill}
        style={styles.fill}
      >
        <SelectionMotion selected={selected} removing={removing} itemKey={itemKey} move={move} style={styles.fill}>
          <View
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.fill, { borderRadius: radius, overflow: 'hidden', backgroundColor: c.well }]}
          >
            {kind === 'video' && still === null ? (
              <VideoFrame uri={uri} />
            ) : (
              <Image
                source={source ? { uri: source } : null}
                contentFit="cover"
                cachePolicy="memory-disk"
                recyclingKey={itemKey}
                style={styles.fill}
                onLoad={onLoad}
              />
            )}
            {kind === 'video' && (
              <View pointerEvents="none" className="bg-media/60" style={styles.play}>
                <Play size={t.icon.micro} color={c.onMedia} strokeWidth={iconStroke(t.icon.micro)} />
                {seconds ? (
                  <Copy
                    size="micro"
                    style={{ color: c.onMedia, fontFamily: t.font.medium, fontVariant: ['tabular-nums'] }}
                  >
                    {clockLabel(seconds)}
                  </Copy>
                ) : null}
              </View>
            )}
            {selected && picker && (
              <View
                pointerEvents="none"
                className="bg-media/30"
                style={[
                  StyleSheet.absoluteFill,
                  { borderRadius: t.radius.control, borderWidth: SELECTED_OUTLINE, borderColor: outline },
                ]}
              >
                {picker && <View style={[styles.innerEdge, { borderColor: c.onSolid }]} />}
              </View>
            )}
            {selecting && (
              <View
                pointerEvents="none"
                className={selected ? undefined : 'bg-media/30'}
                style={[
                  styles.check,
                  !!pickOrder && styles.order,
                  selected
                    ? { backgroundColor: picker ? outline : c.media, borderColor: picker ? c.onSolid : c.onMedia }
                    : { borderColor: c.onMedia },
                ]}
              >
                {pickOrder ? (
                  <Copy
                    size="metadata"
                    maxFontSizeMultiplier={1}
                    style={{ fontFamily: t.font.medium, color: c.onSolid }}
                  >
                    {pickOrder}
                  </Copy>
                ) : (
                  selected && (
                    <Check
                      size={checkSize}
                      color={picker ? c.onSolid : c.onMedia}
                      strokeWidth={iconStroke(checkSize)}
                    />
                  )
                )}
              </View>
            )}
          </View>
          {selected && !picker && (
            <View pointerEvents="none" style={[styles.contour, { borderColor: outline }]}>
              <View style={[styles.halo, { borderColor: c.paper }]} />
            </View>
          )}
        </SelectionMotion>
      </PressSurface>
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
  cell: { width: '100%', aspectRatio: 1 },
  photo: { width: '100%', aspectRatio: 4 / 5 },
  order: { width: t.chat.orderPlate, height: t.chat.orderPlate, borderRadius: t.chat.orderPlate / 2 },
  innerEdge: { flex: 1, borderWidth: 1, borderRadius: t.radius.control - SELECTED_OUTLINE },
  contour: {
    position: 'absolute',
    left: -SELECTED_OUTLINE - t.gallery.outlineGap,
    right: -SELECTED_OUTLINE - t.gallery.outlineGap,
    top: -SELECTED_OUTLINE - t.gallery.outlineGap,
    bottom: -SELECTED_OUTLINE - t.gallery.outlineGap,
    borderColor: 'transparent',
    borderWidth: SELECTED_OUTLINE,
    borderRadius: t.gallery.radius + SELECTED_OUTLINE + t.gallery.outlineGap,
  },
  halo: { flex: 1, borderRadius: t.gallery.radius + t.gallery.outlineGap, borderWidth: t.gallery.outlineGap },
  play: {
    position: 'absolute',
    left: t.layout.related,
    bottom: t.layout.related,
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.layout.badgeY,
    borderRadius: t.layout.label,
    paddingHorizontal: t.layout.badgeX,
    paddingVertical: t.layout.badgeY,
  },
  check: {
    position: 'absolute',
    top: t.layout.related,
    right: t.layout.related,
    width: CHECK_PLATE,
    height: CHECK_PLATE,
    borderRadius: CHECK_PLATE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
