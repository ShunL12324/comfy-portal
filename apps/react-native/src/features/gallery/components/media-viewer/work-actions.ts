import {
  Compare,
  Download,
  ImageIcon,
  Info,
  MessageCircle,
  Share,
  SquarePen,
  Trash2,
  Workflow,
  type PortalIcon,
} from '@/constants/icons';
import { Platform } from 'react-native';
import type { MediaViewerItem } from './media-viewer-utils';

export type WorkAction =
  'parameters' | 'assistant' | 'save' | 'share' | 'thumbnail' | 'compare' | 'details' | 'edit' | 'delete';
export type WorkOption = { key: WorkAction; label: string; icon: PortalIcon; destructive?: boolean };

/** All entrances describe the same piece of work. Only list destinations the
 * host can actually open and operations available on this device. */
export function workActions(
  item: MediaViewerItem | undefined,
  options: {
    saved: boolean;
    share: boolean;
    thumbnail: boolean;
    parameters?: boolean;
    compare?: boolean;
    edit?: boolean;
    remove?: boolean;
  },
): WorkOption[] {
  if (!item) return [];
  const noun = item.kind;
  const entries: WorkOption[] = [];
  if (options.parameters) entries.push({ key: 'parameters', label: 'Parameters', icon: Workflow });
  if (options.saved) entries.push({ key: 'assistant', label: 'Ask assistant', icon: MessageCircle });
  entries.push({ key: 'save', label: Platform.OS === 'web' ? 'Download' : 'Save ' + noun, icon: Download });
  if (options.share) entries.push({ key: 'share', label: 'Share', icon: Share });
  if (options.thumbnail && noun === 'image') entries.push({ key: 'thumbnail', label: 'Use as cover', icon: ImageIcon });
  if (options.compare) entries.push({ key: 'compare', label: 'Compare', icon: Compare });
  if (options.saved) entries.push({ key: 'details', label: 'Details', icon: Info });
  if (options.edit) entries.push({ key: 'edit', label: 'Edit workflow', icon: SquarePen });
  if (options.remove) entries.push({ key: 'delete', label: 'Delete ' + noun, icon: Trash2, destructive: true });
  return entries;
}
