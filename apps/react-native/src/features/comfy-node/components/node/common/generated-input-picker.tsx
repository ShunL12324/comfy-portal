import { useMemo, useRef } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { SearchableBottomSheet } from '@/components/common/selectors/bottom-sheet';
import { Copy } from '@/components/ui/design-system/primitives';
import { MediaTile } from '@/features/gallery/components/media-tile';
import { type MediaAsset, useMediaStore } from '@/features/gallery/stores/media-store';
import { showToast } from '@/utils/toast';
import type { PickedFile } from './input-upload';

interface Props {
  media: 'image' | 'video';
  visible: boolean;
  onPick: (file: PickedFile) => void;
  onClose: () => void;
}

/** An explicit choice from the local gallery grants access to one indexed file.
 * Picker results never act as a URI supplied by an imported workflow. */
function galleryFile(item: MediaAsset) {
  try {
    if (!item.path.startsWith('file://')) return;
    const file = new File(item.path);
    const root = new Directory(Paths.document, 'media-v2');
    if (!file.name || file.uri !== new File(root, file.name).uri || !file.exists) return;
    return { uri: file.uri, name: file.name, mimeType: file.type || undefined };
  } catch {
    return;
  }
}
const ignore = () => {};

export function GeneratedInputPicker({ media, visible, onPick, onClose }: Props) {
  const all = useMediaStore((state) => state.assets);
  const assets = useMemo(
    () => new Map(all.filter((item) => item.kind === media).map((item) => [item.id, item])),
    [all, media],
  );
  const options = useMemo(
    () => Array.from(assets.keys(), (value, i) => ({ value, label: `${media} ${i + 1}` })),
    [assets, media],
  );
  const chosen = useRef(false);
  const select = (id: string) => {
    if (!visible || chosen.current) return;
    const asset = assets.get(id);
    const file = asset && useMediaStore.getState().assets.includes(asset) && galleryFile(asset);
    if (!file) {
      showToast.error('File unavailable', 'Choose another item from Gallery.');
      return;
    }
    chosen.current = true;
    onClose();
    onPick(file);
  };
  return (
    <SearchableBottomSheet
      title="Gallery"
      isVisible={visible}
      onClose={onClose}
      options={options}
      numColumns={3}
      showSearch={false}
      showRefreshButton={false}
      onSelect={select}
      emptyComponent={<Copy muted>No {media === 'video' ? 'videos' : 'images'} in Gallery</Copy>}
      renderItem={({ value, label }) => {
        const item = assets.get(value);
        return (
          item && (
            <MediaTile
              key={item.id}
              uri={item.path}
              assetId={item.id}
              kind={item.kind}
              description={label}
              selecting={false}
              selected={false}
              onPress={() => select(value)}
              onLongPress={ignore}
            />
          )
        );
      }}
    />
  );
}
