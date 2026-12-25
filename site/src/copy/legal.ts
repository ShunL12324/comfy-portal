// The privacy policy and the terms. Their words live in docs/*.md, which the apps carry with them; nothing is written here twice.
import privacy from '../../../docs/privacy.md?raw';
import terms from '../../../docs/terms.md?raw';
import zhPrivacy from '../../../docs/zh/privacy.md?raw';
import zhTerms from '../../../docs/zh/terms.md?raw';

export const legal = {
  en: {
    privacy: { source: privacy, name: 'Privacy Policy', text: 'What Comfy Portal keeps on your device, what it sends, and to whom.' },
    terms: { source: terms, name: 'Terms of Service', text: 'The terms for using Comfy Portal.' },
  },
  zh: {
    privacy: { source: zhPrivacy, name: '隐私政策', text: 'Comfy Portal 将哪些内容保存在你的设备上，又会将哪些内容发往何处。' },
    terms: { source: zhTerms, name: '服务条款', text: '使用 Comfy Portal 的条款。' },
  },
} as const;

export interface Item {
  text: string;
  list: Item[];
}
export type Block = { kind: 'h3' | 'p'; text: string } | { kind: 'ul'; list: Item[] };
export interface Part {
  title: string;
  blocks: Block[];
}

/** Markdown as far as these pages use it: headings, paragraphs and lists. What it cannot read is an error, not a gap in the text. */
export function read(source: string) {
  const lines = source.replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '').split('\n');
  let title = '';
  let date = '';
  const parts: Part[] = [{ title: '', blocks: [] }];
  let open: Block | null = null;
  for (const line of lines) {
    const blocks = parts[parts.length - 1].blocks;
    const list = line.match(/^( *)- (.+)$/);
    if (!line.trim()) open = null;
    else if (list) {
      if (open?.kind !== 'ul') blocks.push((open = { kind: 'ul', list: [] }));
      const deep = list[1].length / 2;
      let into = open.list;
      for (let i = 0; i < deep; i++) into = into[into.length - 1].list;
      into.push({ text: list[2], list: [] });
    } else if (/^# /.test(line)) title = line.slice(2);
    else if (/^## /.test(line)) parts.push({ title: line.slice(3), blocks: [] });
    else if (/^### /.test(line)) blocks.push({ kind: 'h3', text: line.slice(4) });
    else if (/^[#>|`=~]|^\d+\. |^[*+] |^ |^!\[/.test(line)) throw new Error(`This Markdown is not known here: ${line}`);
    else if (!date && parts.length === 1) date = line.replace(/^\*(.+)\*$/, '$1');
    else if (open?.kind === 'p') open.text += ` ${line}`;
    else blocks.push((open = { kind: 'p', text: line }));
  }
  return { title, date, lead: parts[0].blocks, parts: parts.slice(1) };
}
