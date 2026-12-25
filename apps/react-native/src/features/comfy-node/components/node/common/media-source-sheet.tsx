import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { GeneratedInputPicker } from './generated-input-picker';
import type { PickedFile } from './input-upload';
import { Platform } from 'react-native';
import { Camera, GalleryStack, Folder, HardDrive, Image as ImageIcon, type PortalIcon } from '@/constants/icons';
import { forwardRef, useImperativeHandle, useRef, useState } from 'react';

export type MediaSource = 'server' | 'library' | 'files' | 'camera';

export interface MediaSourceSheetRef {
  present: () => void;
  /** Closes without acting on any choice, e.g. when an upload starts from elsewhere. */
  dismiss: () => void;
}

interface MediaSourceSheetProps {
  title: string;
  media?: 'image' | 'video' | 'audio';
  onGallery?: (picked: PickedFile) => void;
  uploads: Exclude<MediaSource, 'server'>[];
  /** Runs once the sheet has closed, so a system picker never opens over it. */
  onPick: (source: MediaSource) => void;
}

const UPLOAD_ROWS: Record<Exclude<MediaSource, 'server'>, { icon: PortalIcon; label: string }> = {
  library: { icon: ImageIcon, label: 'Photo library' },
  files: { icon: Folder, label: 'Files' },
  camera: { icon: Camera, label: 'Camera' },
};

/**
 * Where a loader node's file comes from: a file already in the server's
 * `input/` folder, or an upload. Shared by Load Image and the video and audio loaders.
 * An action-list sheet: choosing a row closes it, dismissing it is the Cancel.
 */
export const MediaSourceSheet = forwardRef<MediaSourceSheetRef, MediaSourceSheetProps>(function MediaSourceSheet(
  { title, uploads, onPick, media = 'image', onGallery },
  ref,
) {
  const [open, setOpen] = useState(false);
  const [gallery, setGallery] = useState(false);
  const [instance, changeInstance] = useState(0);
  const pendingRef = useRef<MediaSource | 'gallery' | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      present: () => setOpen(true),
      dismiss: () => {
        pendingRef.current = null;
        setGallery(false);
        setOpen(false);
      },
    }),
    [],
  );

  const choose = (source: MediaSource | 'gallery') => {
    pendingRef.current = source;
    setOpen(false);
  };

  const handleDismiss = () => {
    const source = pendingRef.current;
    pendingRef.current = null;
    if (source === 'gallery') {
      changeInstance((i) => i + 1);
      setGallery(true);
    } else if (source) onPick(source);
  };

  return (
    <>
      <Sheet open={open} onClose={() => setOpen(false)} onDismiss={handleDismiss} title={title} stackBehavior="push">
        {uploads.map((source) => (
          <SheetOption key={source} {...UPLOAD_ROWS[source]} onPress={() => choose(source)} />
        ))}
        {Platform.OS !== 'web' && onGallery && (
          <SheetOption label="Gallery" icon={GalleryStack} onPress={() => choose('gallery')} />
        )}
        <SheetOption
          icon={HardDrive}
          label={media === 'audio' ? 'Server audio' : media === 'video' ? 'Server videos' : 'Server images'}
          onPress={() => choose('server')}
        />
      </Sheet>
      {instance > 0 && onGallery && media !== 'audio' && (
        <GeneratedInputPicker
          key={instance}
          visible={gallery}
          media={media}
          onPick={onGallery}
          onClose={() => setGallery(false)}
        />
      )}
    </>
  );
});
