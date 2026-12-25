import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { showToast } from '@/utils/toast';
import { generateUUID } from '@/utils/uuid';
import type { FileUIPart, UIMessage } from 'ai';
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

/** Something picked for the next message, kept on the device until it is sent. */
export interface Attachment {
  id: string;
  /** Its file name, which the agent's shell also uses. */
  name: string;
  mediaType: string;
  uri: string;
  /** Bytes, when known. */
  size?: number;
}

/** Per message. */
export const MAX_ATTACHMENTS = 6;
/** A larger file would bloat the agent's saved shell (whose snapshot stops saving past 64 MB). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** Images are scaled to fit this on their long edge: what vision models read at full detail, at a fraction of a photo's bytes. */
const IMAGE_EDGE = 1568;
const JPEG_QUALITY = 0.85;

/** Where attachments are kept. Messages store their full URI, but the app's folder moves between installs on iOS, so it is rebuilt from the name (see attachmentUri). */
const FOLDER = 'chat-attachments';
const folder = () => {
  const directory = new Directory(Paths.document, FOLDER);
  if (!directory.exists) directory.create({ intermediates: true });
  return directory;
};

export const isImage = (mediaType: string) => mediaType.startsWith('image/');

const stem = (name: string) => name.replace(/\.[^.]+$/, '') || 'image';
const extension = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? 'bin';

export type TrackCopy = (item: Attachment, cleanup: () => void) => void;

/** Copied into the app's attachments folder, so it outlives the picker's cache. On web the picker's URI is kept. */
async function keep(
  uri: string,
  name: string,
  mediaType: string,
  track: TrackCopy,
  size?: number,
): Promise<Attachment> {
  const id = generateUUID();
  if (Platform.OS === 'web') return { id, name, mediaType, uri, size };
  const destination = new File(folder(), `${id}.${extension(name)}`);
  // Reserve a new file exclusively. A collision must never overwrite or remove an older copy.
  destination.create({ overwrite: false });
  const cleanup = () => {
    try {
      if (destination.exists) destination.delete();
    } catch {
      // Cleanup is best-effort and must not prevent releasing other copies.
    }
  };
  try {
    await new File(uri).copy(destination, { overwrite: true });
    const item = { id, name, mediaType, uri: destination.uri, size: size ?? destination.size ?? undefined };
    track(item, cleanup);
    return item;
  } catch (error) {
    cleanup();
    throw error;
  }
}

/**
 * Re-encoded as JPEG and scaled to IMAGE_EDGE: the picker can hand over HEIC
 * labelled as JPEG (see the Load Image node), and a full photo is several
 * megabytes on every request that carries the conversation.
 */
async function keepImage(uri: string, name: string, track: TrackCopy): Promise<Attachment> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const context = ImageManipulator.manipulate(uri);
  if (Math.max(original.width, original.height) > IMAGE_EDGE)
    context.resize(original.width >= original.height ? { width: IMAGE_EDGE } : { height: IMAGE_EDGE });
  const saved = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: JPEG_QUALITY });
  return keep(saved.uri, `${stem(name)}.jpg`, 'image/jpeg', track);
}

async function settle(work: Promise<Attachment>[]): Promise<Attachment[]> {
  const results = await Promise.allSettled(work);
  const kept = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
  if (kept.length < results.length) showToast.error('Some files not attached', undefined);
  return kept;
}

/** Photos from the library, up to `limit`. */
export async function pickPhotos(limit: number, track: TrackCopy): Promise<Attachment[]> {
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    showToast.error('Photos access needed', 'Allow access in Settings to choose from Photos');
    return [];
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: limit > 1,
    selectionLimit: limit,
    quality: 1,
    shouldDownloadFromNetwork: true,
  });
  if (result.canceled) return [];
  return settle(
    result.assets.slice(0, limit).map((asset) => keepImage(asset.uri, asset.fileName ?? 'photo.jpg', track)),
  );
}

export async function takePhoto(_limit: number, track: TrackCopy): Promise<Attachment[]> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    showToast.error('Camera access needed', 'Allow access in Settings to take a photo');
    return [];
  }
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
  if (result.canceled || !result.assets[0]) return [];
  return settle([keepImage(result.assets[0].uri, result.assets[0].fileName ?? 'photo.jpg', track)]);
}

/** Any files, up to `limit`; images among them are treated as photos. */
export async function pickFiles(limit: number, track: TrackCopy, photosOnly = false): Promise<Attachment[]> {
  const result = await DocumentPicker.getDocumentAsync({
    type: photosOnly ? 'image/*' : '*/*',
    multiple: limit > 1,
    copyToCacheDirectory: true,
  });
  if (result.canceled) return [];
  const assets = result.assets.slice(0, limit);
  const tooBig = assets.filter((asset) => (asset.size ?? 0) > MAX_FILE_BYTES);
  if (tooBig.length) showToast.error(`Files over ${MAX_FILE_BYTES / 1024 / 1024} MB can't be attached`, tooBig[0].name);
  return settle(
    assets
      .filter((asset) => !tooBig.includes(asset))
      .map((asset) => {
        const mediaType = asset.mimeType ?? 'application/octet-stream';
        return photosOnly || isImage(mediaType)
          ? keepImage(asset.uri, asset.name, track)
          : keep(asset.uri, asset.name, mediaType, track, asset.size);
      }),
  );
}

/** Images from the Gallery: what your servers made. */
export function fromGallery(assets: MediaAsset[], track: TrackCopy): Promise<Attachment[]> {
  return settle(assets.map((asset) => keepImage(asset.path, asset.path.split('/').pop() ?? 'image.jpg', track)));
}

/** The part a sent attachment becomes; `name` is what the host saved it as. */
export function toFilePart(attachment: Attachment, name = attachment.name): FileUIPart {
  return { type: 'file', mediaType: attachment.mediaType, filename: name, url: attachment.uri };
}

/** A sent file's place on this device now (see FOLDER). */
export function attachmentUri(url: string): string {
  if (Platform.OS === 'web') return url;
  const marker = `/${FOLDER}/`;
  const at = url.indexOf(marker);
  return at < 0 ? url : new File(Paths.document, FOLDER, url.slice(at + marker.length)).uri;
}

/** The file's bytes, from where it is kept. */
export async function attachmentBytes(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') return new Uint8Array(await (await fetch(uri)).arrayBuffer());
  return new File(attachmentUri(uri)).bytes();
}

/** A transcript is data. A tap may open its own saved attachment but not arbitrary
 * local paths, deep links or a URL supplied by a model. */
export function isSavedAttachment(url: string, web = Platform.OS === 'web') {
  if (web) return /^(?:blob:|data:)/.test(url);
  return /^file:\/\/\/[^?#]*\/chat-attachments\/[\w-]+\.[a-zA-Z0-9]+$/.test(url);
}

export async function previewAttachment(file: FileUIPart) {
  if (!isSavedAttachment(file.url)) return;
  const uri = attachmentUri(file.url);
  if (Platform.OS !== 'web' && !new File(uri).exists) return;
  if (isImage(file.mediaType)) return { kind: 'image' as const, uri };
  const bytes = await attachmentBytes(uri);
  const text =
    /^text\/|^(?:application\/(?:json|xml)|[^;]+[+]json)(?:;|$)/i.test(file.mediaType) ||
    /\.(?:txt|json|md|csv|tsv|yaml|yml|xml)$/i.test(file.filename ?? '');
  const cap = 32000;
  return {
    kind: 'file' as const,
    size: bytes.byteLength,
    truncated: text && bytes.byteLength > cap,
    content: text ? new TextDecoder().decode(bytes.subarray(0, cap)) : undefined,
  };
}
const dataUrls = new Map<string, string>();

/** A data URL for an image part, read once and remembered: a turn sends the conversation on every step. */
async function readDataUrl(part: FileUIPart): Promise<string | null> {
  if (!isSavedAttachment(part.url)) return null;
  const cached = dataUrls.get(part.url);
  if (cached) return cached;
  try {
    let url: string;
    if (Platform.OS === 'web') {
      const blob = await (await fetch(part.url)).blob();
      url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
      });
    } else {
      url = `data:${part.mediaType};base64,${await new File(attachmentUri(part.url)).base64()}`;
    }
    dataUrls.set(part.url, url);
    return url;
  } catch {
    return null;
  }
}

/**
 * What the model gets for your attachments. Images go inline as data URLs,
 * which every provider accepts (a device path means nothing to one); other
 * files go only by the host's note, since providers take few file types. The
 * stored transcript keeps the device paths.
 */
export async function filesForModel(
  messages: UIMessage[],
  note?: (files: FileUIPart[]) => string,
  read: (part: FileUIPart) => Promise<string | null> = readDataUrl,
): Promise<UIMessage[]> {
  if (!messages.some((message) => message.parts.some((part) => part.type === 'file'))) return messages;
  return Promise.all(
    messages.map(async (message) => {
      const files = message.parts.filter((part): part is FileUIPart => part.type === 'file');
      if (!files.length) return message;
      const parts: UIMessage['parts'] = [];
      for (const part of message.parts) {
        if (part.type !== 'file') parts.push(part);
        else if (isImage(part.mediaType)) {
          const url = await read(part);
          if (url) parts.push({ ...part, url });
        }
      }
      const text = note?.(files);
      if (text) parts.push({ type: 'text', text });
      return { ...message, parts };
    }),
  );
}

/** Delete the kept files a transcript refers to (a conversation being removed). */
export function deleteAttachments(messages: UIMessage[]): void {
  if (Platform.OS === 'web') return;
  for (const message of messages)
    for (const part of message.parts) {
      if (part.type !== 'file' || !isSavedAttachment(part.url)) continue;
      dataUrls.delete(part.url);
      try {
        const file = new File(attachmentUri(part.url));
        if (file.exists) file.delete();
      } catch {
        // Already gone.
      }
    }
}

/** `14 KB`, `1.8 MB`. */
/** How a host's agent gets the files, beyond the images the model sees. */
export interface AttachmentHost {
  photosOnly?: boolean;
  /** Make the files available to the agent (the Agent screen saves them in its shell); returns the parts to send, named as saved. */
  save: (attachments: Attachment[]) => Promise<FileUIPart[]>;
  /** What the model reads about a message's files. */
  note: (files: FileUIPart[]) => string;
}

/** Workflows and saved results can accept inline photos, without giving these tools a shell. */
export const photoAttachments: AttachmentHost = {
  photosOnly: true,
  save: async (attachments) => {
    const reads = await Promise.allSettled(
      attachments.map(async (attachment) => {
        if (!isImage(attachment.mediaType)) throw new Error('Images only');
        await attachmentBytes(attachment.uri);
        return toFilePart(attachment);
      }),
    );
    return reads.map((read) => {
      if (read.status === 'rejected') throw read.reason;
      return read.value;
    });
  },
  note: () => '',
};
