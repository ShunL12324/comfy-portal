import { isVideoUrl } from '@/features/generation/utils/media';

export type MediaViewerKind = 'image' | 'video';

/** One page of the viewer: a local file URI on native, a server URL on web. */
export interface MediaViewerItem {
  uri: string;
  kind: MediaViewerKind;
  /** Gallery can disambiguate saved outputs that share a server reference on web. */
  assetId?: string;
}

/** Icon actions on the top bar, right-aligned in this order. */
export type MediaViewerBarAction = 'save' | 'share';
/** Actions too rare for the bar, behind its `⋯` overflow menu. */
export type MediaViewerMenuAction = 'thumbnail' | 'details' | 'delete';

/** For callers that only hold URLs (run results, history); the extension decides the kind. */
export function toViewerItem(uri: string): MediaViewerItem {
  return { uri, kind: isVideoUrl(uri) ? 'video' : 'image' };
}

/** Keeps an index inside a list of `length` items; an empty list pins it to 0. */
export function clampIndex(index: number, length: number): number {
  if (length <= 0 || !Number.isFinite(index)) return 0;
  return Math.min(Math.max(Math.round(index), 0), length - 1);
}

/** "3 / 12": position out of total. Nothing for a single item, where it would only add noise. */
export function formatCounter(index: number, length: number): string | undefined {
  if (length <= 1) return undefined;
  return `${clampIndex(index, length) + 1} / ${length}`;
}

/** The page a horizontal pager rests on, from its scroll offset. */
export function pageFromOffset(offset: number, pageWidth: number, length: number): number {
  if (pageWidth <= 0) return 0;
  return clampIndex(offset / pageWidth, length);
}

/**
 * Where the viewer lands after deleting the item at `deletedIndex`, given how
 * many remain: the next item, which has slid into the same place, or the
 * previous one when the last was deleted. -1 when nothing is left, which closes it.
 */
export function indexAfterDelete(deletedIndex: number, remaining: number): number {
  if (remaining <= 0) return -1;
  return clampIndex(deletedIndex, remaining);
}

/**
 * The top bar's actions for the item on screen. Save is always offered (a
 * download on web); Share only where a share sheet exists; Delete only where
 * the opening screen can delete. Delete and Set as workflow thumbnail share
 * the overflow menu. Only images from a known workflow can become thumbnails.
 * The viewer never shows a control that cannot work, nor an empty menu. A
 * view-only item (a server file streamed for preview, not a local result)
 * offers nothing: there is no local file to save or share.
 */
export function getViewerActions({
  canShare,
  canSetThumbnail,
  canShowDetails = false,
  canDelete,
  kind,
  viewOnly = false,
}: {
  canShare: boolean;
  canSetThumbnail: boolean;
  canShowDetails?: boolean;
  canDelete: boolean;
  kind: MediaViewerKind | undefined;
  viewOnly?: boolean;
}): { bar: MediaViewerBarAction[]; menu: MediaViewerMenuAction[] } {
  if (!kind || viewOnly) return { bar: [], menu: [] };
  const bar: MediaViewerBarAction[] = ['save'];
  if (canShare) bar.push('share');
  // A workflow thumbnail is a still; a video cannot be one.
  const menu: MediaViewerMenuAction[] = canSetThumbnail && kind === 'image' ? ['thumbnail'] : [];
  if (canShowDetails) menu.push('details');
  if (canDelete) menu.push('delete');
  return { bar, menu };
}

/** Movement and commitment are independent. A long drag can approach
 * the source but must never pass it and come back on release. */
export function dragExposure(translationY: number, height: number) {
  'worklet';
  if (height <= 0 || translationY >= 0) return 1;
  return Math.exp(translationY / Math.min(170, height * 0.23));
}

export const DISMISS_VELOCITY = 570;
export function shouldDismiss(translationY: number, velocityY: number, height: number) {
  'worklet';
  return height > 0 && (translationY < -96 || (translationY < -43 && velocityY < -DISMISS_VELOCITY));
}
