import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { isVideoUrl } from './media';
import type { ResultPage } from './run-results';
import { indexResults, type ResultScope } from './result-assets';

export interface ResultLabel {
  title: string;
  assetId?: string;
  unavailable?: boolean;
  id?: string;
  detail: string;
  spoken: string;
  kind: 'image' | 'video' | 'pending';
}

/** A display label can be supplied by a remote workflow. Never index a file
 * location, query string, original URL or the graph itself. */
export function workName(text: unknown) {
  if (typeof text !== 'string') return;
  const clean = text.trim();
  if (!clean || /(?:[a-z]+:\/\/|^[/\\]|[?&][^\s=]+=[^\s]*)/i.test(clean)) return;
  return clean;
}

/** Only the filename field of a structured server ID is suitable for display.
 * Original URLs and local file paths can contain connection or user information. */
export function filenameOf(sourceId: string | undefined): string | undefined {
  if (typeof sourceId !== 'string' || !sourceId.startsWith('[')) return;
  try {
    const fields: unknown = JSON.parse(sourceId);
    if (!Array.isArray(fields) || typeof fields[0] !== 'string') return;
    const name = fields[0].trim();
    if (!name || /[\\/?:#\u0000-\u001f]/.test(name)) return;
    return name;
  } catch {
    return;
  }
}

// A single Save node often emits several files. Its command name cannot
// tell them apart. Preserve authored labels and never guess from a URL.
export function workTitle(metadata?: MediaAsset['metadata'], fallback?: string) {
  const title = workName(metadata?.outputNode?.title) || workName(fallback);
  const filename = filenameOf(metadata?.sourceId);
  if (!title || !filename || !/^(?:save|preview)(?:\s*(?:images?|videos?))?$/i.test(title)) {
    return title || filename;
  }
  return filename.replace(/\.(mp4|mov|m4v|webm|png|jpe?g|gif|webp|avif)$/i, '').trim() || title;
}

export function outputFormat(uri: string, filename?: string) {
  return (filename ?? uri.split(/[?#]/)[0]).match(/\.(mp4|mov|m4v|webm|png|jpe?g|gif|webp|avif)$/i)?.[1]?.toUpperCase();
}

export function resultLabels(pages: ResultPage[], assets: readonly MediaAsset[], scope?: ResultScope): ResultLabel[] {
  const needed = new Set(pages.flatMap((page) => (page.kind === 'media' ? [page.uri] : [])));
  const lookup = indexResults(needed, assets, scope);
  return pages.map((page, index) => {
    const ordinal = `${index + 1} of ${pages.length}`;
    if (page.kind === 'pending')
      return {
        kind: 'pending',
        // The task line or button owns the verb. This is a slot, not a count of files saved.
        title: `Result ${ordinal}`,
        detail: 'Results appear here as they finish',
        spoken: `Saving ${ordinal}`,
      };
    const { asset, unavailable } = lookup(page.uri, scope?.assetIds?.[index]);
    if (unavailable)
      return {
        kind: 'image',
        unavailable: true,
        title: 'Unavailable',
        detail: 'Choose this work again in History',
        spoken: `Output ${ordinal} unavailable. Choose this work again in History.`,
      };
    const kind = asset?.kind ?? (isVideoUrl(page.uri) ? 'video' : 'image');
    const noun = kind === 'video' ? 'Video' : 'Image';
    const filename = filenameOf(asset?.metadata?.sourceId);
    const ext = outputFormat(page.uri, filename);
    const node = asset?.metadata?.outputNode;
    const title = workTitle(asset?.metadata) || `${noun} ${index + 1}`;
    const nodeId = workName(node?.id);
    const id = nodeId ? '#' + nodeId : undefined;
    const detail = ext ? `${ext} · ${noun}` : noun;
    return { title, id, kind, detail, assetId: asset?.id, spoken: [title, id, ordinal].filter(Boolean).join(' · ') };
  });
}
