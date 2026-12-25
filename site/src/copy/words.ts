const cut = new Intl.Segmenter('zh', { granularity: 'word' });
/** Words the segmenter does not know. */
const TERMS = /(Wi-Fi|路由器|服务器|服务商|工作流|浏览器|剪贴板|二维码|防火墙|提示词|采样器|钥匙串|安装包|图库|显存|预览|密钥|端口|控件|征得|噪点|轻点|连线|改动|用尽|页面|本页|问问|同一个|上一代|每一幅|无妨|连上|随时|目前|互联网|域名|带上|上传|隔空投送|云盘|单个|文生图|随处|用户名|加号|较早|公网|两三|填好|换上|换成|无需|怎么办|两种|三种|一款|存于|写入|适用|才会|单独|远程|回放|写信至)/;
/** Small words that lean on the one before them: 预览后, 工作流里. */
const LEANS = /^[后前里中内外上下时的了着过]$/;
/** Small words that belong to the one after them: 请编辑, 并检查. */
const LEADS = /^[请将从在并让把由为再也还可被向以与和或及带]$/;
const HAN = /[\u4e00-\u9fff]/;
/** Names of two words. */
const NAMES = /\b(App|Comfy) (Store|Portal)\b/g;

/** Text in pieces. A line must not break inside a `whole` one: Wi-Fi, and Chinese words of more than one character. */
export function words(text: string) {
  text = text.replace(NAMES, '$1\u00a0$2');
  if (!HAN.test(text)) return text.split(/(Wi-Fi)/).filter(Boolean).map((part) => ({ text: part, whole: part === 'Wi-Fi' }));
  text = text.replace(/^ (?=[后前里中内外上下时的])/, '\u00a0');
  const list: { text: string; whole: boolean }[] = [];
  const add = (piece: string, whole: boolean) => {
    const last = list[list.length - 1];
    if (last?.whole && LEADS.test(last.text) && whole) return void (last.text += piece);
    if (LEADS.test(piece)) return void list.push({ text: piece, whole: true });
    // "App 里" stays together, too.
    if (LEANS.test(piece) && last && !last.whole && / $/.test(last.text)) return void (last.text = `${last.text.slice(0, -1)}\u00a0${piece}`);
    if ((last?.whole && LEANS.test(piece)) || (!whole && last && !last.whole)) last.text += piece;
    else list.push({ text: piece, whole });
  };
  for (const part of text.split(TERMS).filter(Boolean)) {
    if (TERMS.test(part)) add(part, true);
    else for (const { segment } of cut.segment(part)) add(segment, /^[\u4e00-\u9fff]{2,6}$/.test(segment));
  }
  return list;
}
