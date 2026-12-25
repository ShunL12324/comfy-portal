const cut = new Intl.Segmenter('zh', { granularity: 'word' });
/** Chinese text in pieces: words of more than one character are `whole`, a line must not break inside them. */
export function words(text: string) {
  if (!/[\u4e00-\u9fff]/.test(text)) return [{ text, whole: false }];
  const list: { text: string; whole: boolean }[] = [];
  for (const { segment } of cut.segment(text)) {
    const whole = /^[\u4e00-\u9fff]{2,6}$/.test(segment);
    const last = list[list.length - 1];
    if (!whole && last && !last.whole) last.text += segment;
    else list.push({ text: segment, whole });
  }
  return list;
}
