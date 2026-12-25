import { useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { nativeFontName } from '@/constants/font-assets';
import { useMemo } from 'react';
import type { MarkdownStyle } from 'react-native-enriched-markdown';

/**
 * Native Markdown styles from the design tokens (react-native-enriched-markdown),
 * the agent’s replies use the current prose face with 10 points
 * between blocks, Plex Mono for code on the sunken fill, tables outlined
 * with a quiet mono header and no zebra rows.
 *
 * Every colour is set: the library's defaults are a light GitHub palette
 * (white table rows, pink inline code, a navy code block) that would show
 * through on whichever role is left out. Faces go through nativeFontName:
 * the view looks them up itself, and an alias it can't find falls back to
 * the system font.
 */
export function useMarkdownStyle(role: 'message' | 'article' | 'guide' = 'message'): MarkdownStyle {
  const c = useDesign();
  return useMemo(() => {
    const article = role !== 'message';
    const sans = nativeFontName(t.font.sans);
    const semibold = nativeFontName(t.font.semibold);
    const medium = nativeFontName(t.font.medium);
    const mono = nativeFontName(t.font.mono);
    const body = {
      fontSize: t.type.prose,
      lineHeight: article ? t.article.leading : t.leading.prose,
      fontFamily: sans,
      color: c.ink,
    };
    const small = {
      fontSize: article ? t.type.metadata : t.type.label,
      lineHeight: t.leading.label,
      fontFamily: sans,
      color: c.ink,
    };
    const block = { marginTop: 0, marginBottom: article ? t.article.paragraph : t.layout.rowY };
    const heading = {
      fontFamily: semibold,
      color: c.ink,
      marginTop: t.layout.field,
      marginBottom: article ? t.article.afterHeading : t.layout.label,
    };
    return {
      paragraph: { ...body, ...block },
      h1: { ...heading, fontSize: t.type.heading, lineHeight: t.leading.heading },
      h2: {
        ...heading,
        ...(article
          ? { ...t.article.heading, marginTop: role === 'guide' ? t.layout.field : t.article.beforeHeading }
          : { fontSize: t.type.section, lineHeight: t.leading.section }),
      },
      // Below the second level a heading is a label over its block, not a title.
      h3: article
        ? { ...heading, fontSize: t.type.heading, lineHeight: t.leading.heading }
        : { ...heading, fontFamily: medium, color: c.secondary, fontSize: t.type.body, lineHeight: t.leading.body },
      h4: { ...heading, fontFamily: medium, color: c.secondary, fontSize: t.type.body, lineHeight: t.leading.body },
      h5: { ...heading, fontFamily: medium, color: c.secondary, fontSize: t.type.body, lineHeight: t.leading.body },
      h6: { ...heading, fontFamily: medium, color: c.secondary, fontSize: t.type.body, lineHeight: t.leading.body },
      strong: { fontFamily: semibold, color: c.ink },
      em: { fontFamily: nativeFontName(t.font.sansItalic), color: c.ink },
      strikethrough: { color: c.muted },
      underline: { color: c.ink },
      link: { color: article ? c.ink : c.tint, underline: true, backgroundColor: 'transparent' },
      blockquote: {
        ...body,
        ...block,
        color: c.secondary,
        // A callout on the sunken fill; the renderer reads a clear fill as unset and draws its own grey.
        backgroundColor: article ? c.paper : c.well,
        borderColor: article ? c.line : c.boundary,
        borderWidth: 2,
        borderRadius: 0,
        gapWidth: t.layout.field,
        padding: t.layout.related,
      },
      list: {
        ...body,
        ...block,
        bulletColor: c.muted,
        bulletSize: 5,
        markerColor: c.muted,
        markerFontWeight: '400',
        // One marker column for bullets and numbers, so nested items line up under their parent's text.
        markerMinWidth: t.layout.inset,
        gapWidth: t.layout.related,
        marginLeft: article ? 0 : t.layout.label,
        itemSpacing: article ? t.layout.related : t.layout.label / 2,
      },
      code: {
        fontFamily: mono,
        fontSize: article ? t.type.metadata : t.type.label,
        color: c.ink,
        backgroundColor: c.well,
        borderColor: c.well,
      },
      codeBlock: {
        ...small,
        ...block,
        fontFamily: mono,
        backgroundColor: c.well,
        borderColor: c.line,
        borderWidth: 1,
        borderRadius: t.radius.panel,
        padding: t.layout.field,
        // The theme is monochrome; syntax reads by weight of grey, not hue.
        syntaxColors: {
          keyword: c.ink,
          operator: c.secondary,
          punctuation: c.muted,
          string: c.secondary,
          number: c.secondary,
          constant: c.secondary,
          comment: c.muted,
          function: c.ink,
          type: c.ink,
          variable: c.ink,
          property: c.secondary,
          tag: c.ink,
          attribute: c.secondary,
          embedded: c.ink,
        },
      },
      table: {
        ...small,
        ...block,
        color: c.secondary,
        headerFontFamily: mono,
        headerBackgroundColor: c.well,
        headerTextColor: c.muted,
        rowEvenBackgroundColor: 'transparent',
        rowOddBackgroundColor: 'transparent',
        borderColor: c.line,
        borderWidth: 1,
        borderRadius: t.radius.panel,
        cellPaddingHorizontal: t.layout.rowY,
        cellPaddingVertical: t.layout.status,
      },
      thematicBreak: { color: c.line, height: 1, marginTop: t.layout.related, marginBottom: t.layout.field },
      taskList: {
        checkedColor: c.secondary,
        borderColor: c.boundary,
        checkboxSize: t.icon.small,
        checkboxBorderRadius: t.radius.small,
        checkmarkColor: c.paper,
        checkedTextColor: c.muted,
        checkedStrikethrough: false,
      },
      math: { color: c.ink, backgroundColor: c.well, padding: t.layout.related, ...block },
      inlineMath: { color: c.ink },
      highlight: { color: c.ink, backgroundColor: c.raised },
      video: { backgroundColor: c.media },
      image: { borderRadius: t.radius.panel },
    } as MarkdownStyle;
  }, [c, role]);
}
