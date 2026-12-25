const cut = new Intl.Segmenter('zh', { granularity: 'word' });
/** Words the segmenter does not know. */
const TERMS = /(路由器|服务器|服务商|工作流|浏览器|剪贴板|二维码|防火墙|提示词|采样器|钥匙串|安装包|图库|显存|预览|密钥|端口|控件|征得|噪点|轻点|连线|改动|用尽|页面|本页|问问|同一个|上一代|每一幅|无妨|连上|随时|目前)/;
/** Small words that lean on the one before them: 预览后, 工作流里. */
const LEANS = /^[后前里中内外上下时的了着过]$/;
const HAN = /[\u4e00-\u9fff]/;

/** Chinese text in pieces: words of more than one character are `whole`, a line must not break inside them. */
export function words(text: string) {
  if (!HAN.test(text)) return [{ text, whole: false }];
  const list: { text: string; whole: boolean }[] = [];
  const add = (piece: string, whole: boolean) => {
    const last = list[list.length - 1];
    if ((last?.whole && LEANS.test(piece)) || (!whole && last && !last.whole)) last.text += piece;
    else list.push({ text: piece, whole });
  };
  for (const part of text.split(TERMS).filter(Boolean)) {
    if (TERMS.test(part) && part.length < 4) add(part, true);
    else for (const { segment } of cut.segment(part)) add(segment, /^[\u4e00-\u9fff]{2,6}$/.test(segment));
  }
  return list;
}
