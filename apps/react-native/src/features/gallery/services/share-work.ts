import { receiveFile } from '@/features/quick-action/services/incoming-file';
import { Directory, File } from 'expo-file-system';
import * as Clipboard from 'expo-clipboard';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { saveToLibraryAsync } from '@/services/media-library';
import { filenameOf } from '@/features/generation/utils/result-labels';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { showToast } from '@/utils/toast';

export type ShareDestination = 'copy' | 'files' | 'download' | 'system' | 'workflow';

export function available(asset: MediaAsset) {
  return useMediaStore
    .getState()
    .assets.some((entry) => entry === asset && entry.id === asset.id && entry.path === asset.path);
}

/** Run after both the share sheet and any native viewer have actually closed. */
export function sendToInput(asset: MediaAsset) {
  const source = () => available(asset);
  if (!source() || asset.kind !== 'image') {
    showToast.error('File unavailable');
    return;
  }
  receiveFile({ kind: 'image', uri: asset.path, name: filenameOf(asset.metadata.sourceId) ?? 'Image', source });
}

async function copyImage(uri: string, current: () => boolean) {
  // Clipboard expects a PNG, including when the original is a JPEG or WebP.
  const context = ImageManipulator.manipulate(uri);
  try {
    const image = await context.renderAsync();
    try {
      if (!current()) throw new Error('Source changed');
      const png = await image.saveAsync({ format: SaveFormat.PNG, base64: true });
      try {
        if (!png.base64) throw new Error('Missing image data');
        if (!current()) throw new Error('Source changed');
        await Clipboard.setImageAsync(png.base64);
      } finally {
        if (png.uri && png.uri !== uri) {
          try {
            new File(png.uri).delete();
          } catch {
            /* temporary image is in the purgeable cache */
          }
        }
      }
    } finally {
      image.release();
    }
  } finally {
    context.release();
  }
}

/** Never interpret cancel as success or replace a document in the selected folder. */
export async function shareWorkFile(
  asset: MediaAsset,
  kind: Exclude<ShareDestination, 'workflow'>,
  active: () => boolean,
) {
  const current = () => active() && available(asset);
  if (!current()) throw new Error('Work is no longer available');
  const file = Platform.OS === 'web' ? undefined : new File(asset.path);
  if (file && !file.exists) throw new Error('File is no longer available');
  try {
    switch (kind) {
      case 'copy':
        if (asset.kind !== 'image') throw new Error('Not an image');
        await copyImage(asset.path, current);
        return 'Copied';
      case 'files': {
        if (!file) throw new Error('Choose Download');
        const folder = await Directory.pickDirectoryAsync();
        if (!current()) throw new Error('Source changed');
        const supplied = filenameOf(asset.metadata.sourceId);
        const name = supplied && !/^(?:\.|\.\.)$|%/u.test(supplied) ? supplied : file.name;
        const destination = new File(folder, name);
        await file.copy(destination, { overwrite: false });
        return 'Saved to Files';
      }
      case 'download':
        await saveToLibraryAsync(asset.path);
        return 'Download started';
      case 'system':
        await Sharing.shareAsync(asset.path);
        return '';
    }
  } catch (error) {
    if (error instanceof Error && /cancel|dismiss|abort/i.test(error.name + ' ' + error.message)) return null;
    throw error;
  }
}
