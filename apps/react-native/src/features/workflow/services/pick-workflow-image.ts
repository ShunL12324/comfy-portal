import { showToast } from '@/utils/toast';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

// Workflows, the Run canvas and history tiles use different aspect ratios. Keep the
// complete frame and let each surface choose its own visible crop.
export function coverSize(width: number, height: number) {
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) return;
  const scale = Math.min(1, 1600 / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Return a picker/cache preview. The workflow pool is written only when the user saves. */
export async function pickWorkflowImage(): Promise<string | undefined> {
  try {
    if (Platform.OS !== 'web') {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showToast.error('Photos access needed', 'Allow Comfy Portal to read Photos to choose an image.');
        return;
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.85,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    const size = coverSize(asset.width, asset.height);
    if (!size) {
      showToast.error('Could not load this image', 'Choose a different cover.');
      return;
    }
    const editor = ImageManipulator.manipulate(asset.uri);
    try {
      if (size.width !== asset.width || size.height !== asset.height) editor.resize(size);
      const image = await editor.renderAsync();
      try {
        const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85, base64: Platform.OS === 'web' });
        return saved.base64 ? `data:image/jpeg;base64,${saved.base64}` : saved.uri;
      } finally {
        image.release();
      }
    } finally {
      editor.release();
    }
  } catch {
    showToast.error('Could not load this image', 'Try choosing a different photo.');
    return;
  }
}
