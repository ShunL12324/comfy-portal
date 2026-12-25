import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { showToast } from '@/utils/toast';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { FileText, X } from '@/constants/icons';
import {
  attachmentUri,
  isImage,
  isSavedAttachment,
  previewAttachment,
  type Attachment,
} from '@/features/ai-assistant/attachments';
import { formatBytes } from '@/utils/format';
import type { FileUIPart } from 'ai';
import { Image } from 'expo-image';
import { Pressable, ScrollView, View } from 'react-native';

/** How far the remove badge stands out past a tile's corner. */
const BADGE_OVERHANG = t.layout.status;
const BADGE = t.icon.large;

/**
 * The composer's tray: what goes with the next message. Images as tiles,
 * other files by name and size; the badge on each removes it. It scrolls
 * sideways when there are more than fit.
 */
export function AttachmentTray({
  attachments,
  onRemove,
}: {
  attachments: Attachment[];
  onRemove: (id: string) => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: t.layout.related - BADGE_OVERHANG }}
    >
      {attachments.map((attachment) => (
        // The badge sits in this frame's corner, so it stays inside what takes touches on Android.
        <View key={attachment.id} style={{ paddingTop: BADGE_OVERHANG, paddingRight: BADGE_OVERHANG }}>
          <AttachmentTile
            name={attachment.name}
            mediaType={attachment.mediaType}
            uri={attachment.uri}
            size={attachment.size}
          />
          <RemoveBadge label={`Remove ${attachment.name}`} onPress={() => onRemove(attachment.id)} />
        </View>
      ))}
    </ScrollView>
  );
}

function AttachmentTile({
  name,
  mediaType,
  uri,
  size,
}: {
  name: string;
  mediaType: string;
  uri: string;
  size?: number;
}) {
  const c = useDesign();
  if (isImage(mediaType))
    return (
      <Image
        source={{ uri }}
        accessibilityLabel={name}
        contentFit="cover"
        style={{
          width: t.chat.attachment,
          height: t.chat.attachment,
          borderRadius: t.radius.control,
          backgroundColor: c.well,
        }}
      />
    );
  return (
    <View
      accessibilityLabel={name}
      style={{
        height: t.chat.attachment,
        maxWidth: t.menu.width - t.chat.attachment,
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.related,
        paddingLeft: t.layout.rowY,
        paddingRight: t.layout.inset,
        borderRadius: t.radius.control,
        backgroundColor: c.well,
      }}
    >
      <FileText size={t.icon.control} color={c.secondary} strokeWidth={iconStroke(t.icon.control)} />
      <View style={{ flexShrink: 1, minWidth: 0 }}>
        <Copy size="label" numberOfLines={1} style={{ fontWeight: '500' }}>
          {name}
        </Copy>
        {size !== undefined && (
          <Copy size="metadata" mono muted>
            {formatBytes(size)}
          </Copy>
        )}
      </View>
    </View>
  );
}

function RemoveBadge({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useDesign();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={(t.height.touch - BADGE) / 2}
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        width: BADGE,
        height: BADGE,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: BADGE / 2,
        borderWidth: 2,
        // Cut out of the field it sits on.
        borderColor: c.card,
        backgroundColor: c.solid,
      }}
    >
      <X size={t.icon.micro} color={c.onSolid} strokeWidth={iconStroke(t.icon.micro)} />
    </Pressable>
  );
}

// Loading a chat must not eagerly pull the full viewer back through the asset assistant.
const Preview = lazy(() =>
  import('@/features/gallery/components/media-viewer').then(({ MediaViewer }) => ({ default: MediaViewer })),
);

export function SentAttachments({ files }: { files: FileUIPart[] }) {
  const [item, setItem] = useState<FileUIPart>();
  const close = useCallback(() => setItem(undefined), []);
  const images = files.filter((file) => isImage(file.mediaType));
  const others = files.filter((file) => !isImage(file.mediaType));
  const c = useDesign();
  return (
    <View style={{ alignItems: 'flex-end', gap: t.layout.related }}>
      {images.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: t.layout.related }}>
          {images.map((file, index) => (
            <PressSurface
              key={file.url + index}
              accessibilityLabel={'Open ' + (file.filename || 'image')}
              accessibilityRole="button"
              feedback="media"
              radius={t.radius.choiceThumb}
              onPress={() => setItem(file)}
              style={{
                width: images.length === 1 ? t.chat.sentImage * 1.5 : t.chat.sentImage,
                aspectRatio: 4 / 5,
                borderRadius: t.radius.choiceThumb,
                overflow: 'hidden',
                backgroundColor: c.well,
              }}
            >
              {isSavedAttachment(file.url) ? (
                <Image
                  source={{ uri: attachmentUri(file.url) }}
                  contentFit="cover"
                  style={{ width: '100%', height: '100%' }}
                />
              ) : (
                <FileText size={t.icon.control} color={c.secondary} />
              )}
            </PressSurface>
          ))}
        </View>
      )}
      {others.map((file, index) => (
        <PressSurface
          key={file.url + index}
          accessibilityLabel={'Open ' + (file.filename || 'file')}
          accessibilityRole="button"
          onPress={() => setItem(file)}
          radius={t.radius.control}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.related,
            maxWidth: '100%',
            paddingHorizontal: t.layout.inset,
            minHeight: t.height.touch + t.layout.label,
            borderRadius: t.radius.control,
            backgroundColor: c.well,
          }}
        >
          <FileText size={t.icon.medium} color={c.secondary} strokeWidth={iconStroke(t.icon.medium)} />
          <Copy numberOfLines={2} style={{ flexShrink: 1 }}>
            {file.filename ?? 'File'}
          </Copy>
        </PressSurface>
      ))}
      {item && files.includes(item) && <AttachmentView key={item.url} item={item} onClose={close} />}
    </View>
  );
}

function AttachmentView({ item, onClose }: { item: FileUIPart; onClose: () => void }) {
  const [ready, setReady] = useState<Awaited<ReturnType<typeof previewAttachment>>>();
  useEffect(() => {
    let active = true;
    void previewAttachment(item)
      .catch(() => undefined)
      .then((value) => {
        if (!active) return;
        if (value) setReady(value);
        else {
          showToast.info('File no longer available');
          onClose();
        }
      });
    return () => {
      active = false;
    };
  }, [item, onClose]);
  if (!ready) return null;
  if (ready.kind === 'image')
    return (
      <Suspense fallback={null}>
        <Preview viewOnly visible initialIndex={0} items={[{ uri: ready.uri, kind: 'image' }]} onClose={onClose} />
      </Suspense>
    );
  return (
    <Sheet title={item.filename || 'File'} open onClose={onClose} stackBehavior="push">
      <Copy muted size="label">
        {formatBytes(ready.size)}
        {ready.truncated ? ' · Preview' : ''}
      </Copy>
      <Copy selectable>{ready.content === undefined ? 'No preview available' : ready.content || 'Empty file'}</Copy>
    </Sheet>
  );
}
