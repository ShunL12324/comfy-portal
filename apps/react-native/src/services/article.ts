import articlePrivacy from '../../../../docs/privacy.md';
import articleZhPrivacy from '../../../../docs/zh/privacy.md';
import articleTerms from '../../../../docs/terms.md';
import articleZhTerms from '../../../../docs/zh/terms.md';
import articleLocal from '../../assets/guide/local.md';
import articleLocalZh from '../../assets/guide/local-zh.md';
import articleRemote from '../../assets/guide/remote.md';
import articleRemoteZh from '../../assets/guide/remote-zh.md';
import articleRunpod from '../../assets/guide/runpod.md';
import articleRunpodZh from '../../assets/guide/runpod-zh.md';
import { connectionGuidePath, docsPageUrl, type GuideTopic } from '@/utils/docs-url';
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

export type LegalArticle = 'privacy' | 'terms';
export type Article = GuideTopic | LegalArticle;
export type ArticleLanguage = 'en' | 'zh';

export function articlePath(topic: Article, language: ArticleLanguage) {
  return topic === 'privacy' || topic === 'terms'
    ? (language === 'zh' ? 'zh/' : '') + topic
    : connectionGuidePath(topic, language);
}

// Metro must see literal paths. Legal text shares the website's canonical sources.
// The connection instructions describe this screen's single Host field.
const files: Record<Article, Record<ArticleLanguage, number>> = {
  privacy: { en: articlePrivacy, zh: articleZhPrivacy },
  terms: { en: articleTerms, zh: articleZhTerms },
  local: { en: articleLocal, zh: articleLocalZh },
  remote: { en: articleRemote, zh: articleRemoteZh },
  runpod: { en: articleRunpod, zh: articleRunpodZh },
};

export function articleText(content: string) {
  const body = content
    .replace(/\r\n?/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n+/, '')
    .replace(/^# [^\n]*\n+/, '')
    .trim();
  if (!body) throw new Error('Empty article');
  return body;
}

export function articleLink(href: string) {
  if (/^\/[^/]/.test(href)) return docsPageUrl(href);
  if (/^https?:\/\//i.test(href)) return href;
  return null;
}

export async function readArticle(topic: Article, language: ArticleLanguage) {
  const asset = await Asset.fromModule(files[topic][language]).downloadAsync();
  if (Platform.OS === 'web') {
    const response = await fetch(asset.localUri ?? asset.uri);
    if (!response.ok) throw new Error('Article unavailable');
    return articleText(await response.text());
  }
  if (!asset.localUri) throw new Error('Missing local article');
  return articleText(await new File(asset.localUri).text());
}
