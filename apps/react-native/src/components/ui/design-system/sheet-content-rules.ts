import type { ViewStyle } from 'react-native';
import { designTokens as t, type DesignColors } from '@/constants/design-tokens';
import { spoken } from '@/utils/spoken';

/**
 * The sheet-content contract's decisions as plain functions, so the blocks in
 * sheet-content.tsx agree and Jest can check them.
 */

/**
 * One fact in a meta line. A plain string is a word or a name and stays sans; `{ value }` is a value (a size,
 * an id, a filename, a count or a time) and is set in mono (decision 6). `{ text, tone }` is a word that says a
 * state needs action, in warning or danger.
 */
export type MetaPart = string | { value: string } | { text: string; tone: 'warning' | 'danger' };

export interface MetaSegment {
  text: string;
  mono: boolean;
  tone?: 'warning' | 'danger';
}

/** The parts that say something, each with its face. Blank parts are dropped so no ` · ` hangs loose. */
export function metaSegments(parts: (MetaPart | null | undefined | false)[] = []): MetaSegment[] {
  const segments: MetaSegment[] = [];
  for (const part of parts) {
    if (!part) continue;
    const segment: MetaSegment =
      typeof part === 'string'
        ? { text: part, mono: false }
        : 'value' in part
          ? { text: part.value, mono: true }
          : { text: part.text, mono: false, tone: part.tone };
    if (segment.text.trim()) segments.push(segment);
  }
  return segments;
}

/** The meta as one phrase for assistive tech: `Diffusion, 11.9 GB, Hugging Face`. */
export function spokenMeta(parts: (MetaPart | null | undefined | false)[] = []): string {
  return spoken(...metaSegments(parts).map((segment) => segment.text));
}

/**
 * How many rows a list in a sheet shows. Up to `limit` rows show in full; a longer list shows `limit` and a
 * last row that opens all of them ("All 14 nodes").
 */
export function previewRows(count: number, limit: number): { shown: number; more: boolean } {
  if (count <= limit) return { shown: count, more: false };
  return { shown: Math.max(0, limit), more: true };
}

/** The tail of a long text: its last `lines` lines, and how many came before them. */
export function tailLines(text: string, lines: number): { text: string; hidden: number } {
  const all = text.replace(/\n+$/, '').split('\n');
  if (all.length <= lines) return { text: all.join('\n'), hidden: 0 };
  return { text: all.slice(-lines).join('\n'), hidden: all.length - lines };
}

/** What a property row reads as: `Size, 11.9 GB`, `Size, loading`, `Size, Unknown, not reported`. */
export function propertyLabel(
  label: string,
  { value, loading, unknown }: { value?: string; loading?: boolean; unknown?: string },
): string {
  if (loading) return spoken(label, 'loading');
  if (value) return spoken(label, value);
  return spoken(label, 'Unknown', unknown);
}

/** The words a progress line can use, by state. */
export type ProgressState = 'ready' | 'running' | 'queued' | 'degraded' | 'offline' | 'failed';

/** A known ratio as a whole percent for assistive tech, or undefined when the total isn't known. */
export function progressPercent(progress?: number): number | undefined {
  if (progress === undefined || !Number.isFinite(progress)) return undefined;
  return Math.round(Math.max(0, Math.min(1, progress)) * 100);
}

/**
 * One row's slice of a `ContentGroup`, for a virtualised list that can't wrap its rows in one (a server's
 * workflows): the `card` fill, the group's corners on the first and last row, the `line` rule above every row
 * but the first.
 */
export function contentGroupRow(c: DesignColors, index: number, count: number): ViewStyle {
  const top = index === 0 ? t.radius.panel : 0;
  const bottom = index === count - 1 ? t.radius.panel : 0;
  return {
    backgroundColor: c.card,
    overflow: 'hidden',
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
    ...(index > 0 ? { borderTopWidth: 1, borderTopColor: c.line } : null),
  };
}
