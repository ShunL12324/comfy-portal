import { isUploadCancelled } from '@/features/comfy-node/utils/input-video';
import { uploadImage } from '@/services/comfy-api';
import { clearNodeSchemaCache } from '@/services/node-schema';
import type { MediaTarget } from './use-media-target';
import { useUploadProgress } from './use-upload-progress';

export interface PickedFile {
  uri: string;
  name: string;
  mimeType?: string;
}

/**
 * Sends a picked file to the server's `input/` folder, the way the media
 * loaders' fields do: `/upload/image` stores any file there (ComfyUI's own
 * frontend uploads audio and video through it too), with progress and cancel.
 * Once stored, the node definition is dropped so its file list refetches.
 * `progress` is `null` while nothing is in flight.
 */
export function useInputUpload(
  { serverId, current }: MediaTarget,
  onUploaded: (name: string, file: PickedFile) => void,
) {
  const { begin, ...info } = useUploadProgress(current);

  const upload = async (file: PickedFile) => {
    if (!current()) return;
    let stop: (() => Promise<void>) | undefined;
    const task = begin(() => stop?.(), file);
    const valid = () => task.current() && current();
    try {
      const transfer = uploadImage(
        file.uri,
        file.name,
        serverId,
        file.mimeType,
        (value) => {
          if (valid()) task.report(value);
        },
        valid,
      );
      stop = transfer.cancel;
      const response = await transfer.promise;
      if (!valid()) return;
      onUploaded(response.name, file);
      clearNodeSchemaCache(serverId);
    } catch (error) {
      if (valid() && !isUploadCancelled(error)) {
        task.fail(() => void upload(file));
      }
    } finally {
      task.finish();
    }
  };

  return { ...info, upload };
}
