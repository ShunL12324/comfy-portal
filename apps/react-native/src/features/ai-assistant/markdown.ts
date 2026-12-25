/** A GitHub table's delimiter row: `|---|:---:|`, `--- | ---`. */
const DELIMITER_ROW = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const FENCE = /^\s*(```|~~~)/;

/**
 * Models often write a table straight under the sentence that introduces it.
 * GitHub renders that as a table; the native parser keeps it in the
 * paragraph as pipes. A blank line before such a table's header row gives
 * both the same result. Code fences are left alone.
 */
export function tidyMarkdown(text: string): string {
  if (!text.includes('|')) return text;
  const lines = text.split('\n');
  const out: string[] = [];
  let fenced = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (FENCE.test(line)) fenced = !fenced;
    const previous = out[out.length - 1];
    if (
      !fenced &&
      line.includes('|') &&
      DELIMITER_ROW.test(lines[i + 1] ?? '') &&
      previous !== undefined &&
      previous.trim() !== '' &&
      !previous.includes('|')
    )
      out.push('');
    out.push(line);
  }
  return out.length === lines.length ? text : out.join('\n');
}
