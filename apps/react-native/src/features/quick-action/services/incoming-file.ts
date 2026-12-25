import type { ResolvedSharePayload } from 'expo-sharing';
import { generateUUID } from '@/utils/uuid';
import { invalidateDelivery } from './shared-image';

type Attachment = {
  kind: 'workflow' | 'image' | 'unsupported';
  name: string;
  uri: string;
  /** A Gallery selection may be deleted or replaced while the chooser is open. */
  source?: () => boolean;
};
export type IncomingFile = Attachment & { id: string; stale?: boolean };
const subscribers = new Set<() => void>();
let current: IncomingFile | undefined;

function publish(file?: IncomingFile) {
  current = file;
  for (const fn of subscribers) fn();
}

export const incomingFile = () => current;

export function subscribeFiles(fn: () => void) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

export function closeFile(file: IncomingFile) {
  if (current === file) publish();
}

export function receiveFile(attachment: Attachment, stale = false) {
  invalidateDelivery();
  publish({ ...attachment, id: generateUUID(), stale });
}

function displayName(title: string) {
  let name = title.split(/[?#]/)[0].split(/[/\\]/).pop() ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    /* keep a literal percent */
  }
  return name.split(/[?#]/)[0].split(/[/\\]/).pop()?.trim() ?? '';
}

/** Only the OS-supplied local copy is eligible. Text, deep links and
 * remote resources never provide a file path or trigger an upload. */
export function classifyFile(payload: ResolvedSharePayload): Attachment {
  const uri = payload.contentUri ?? '';
  const local = /^(file|content):\/\//i.test(uri);
  const name = displayName(payload.originalName || uri);
  const kind = payload.contentType;
  const mime = (payload.contentMimeType ?? payload.mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (local && (kind === 'image' || (kind === 'file' && mime.startsWith('image/'))))
    return { kind: 'image', name: name || 'Image', uri };
  if (local && kind === 'file' && (mime === 'application/json' || /\.json$/i.test(name)))
    return { kind: 'workflow', name: name || 'Workflow.json', uri };
  return { kind: 'unsupported', name: (local && name) || 'File', uri: '' };
}
