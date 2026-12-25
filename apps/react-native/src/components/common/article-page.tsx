import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { BarIcon } from '@/components/ui/design-system/bar-actions';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { useMarkdownStyle } from '@/components/ui/design-system/use-markdown-style';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { designTokens as t } from '@/constants/design-tokens';
import { ExternalLink, ArrowUpRight } from '@/constants/icons';
import { usePageGutter } from '@/hooks/use-device-layout';
import {
  articleLink,
  articlePath,
  readArticle,
  type Article,
  type ArticleLanguage,
  type LegalArticle,
} from '@/services/article';
import { docsPageUrl } from '@/utils/docs-url';
import { showToast } from '@/utils/toast';
import * as Linking from 'expo-linking';
import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { EnrichedMarkdownText } from 'react-native-enriched-markdown';

const md4cFlags = { latexMath: false } as const;

function open(url: string) {
  const target = articleLink(url);
  if (target) void Linking.openURL(target).catch(() => showToast.error('Couldn’t open the browser'));
}
function openLink({ url }: { url: string }) {
  open(url);
}

export function initialLanguage(): ArticleLanguage {
  return /^zh(?:[-_]|$)/i.test(Intl.DateTimeFormat().resolvedOptions().locale) ? 'zh' : 'en';
}

interface Topic {
  topic: Article;
  language: ArticleLanguage;
}
interface Document extends Topic {
  onLanguage: (language: ArticleLanguage) => void;
}

export function ArticleScreen({
  topic,
  language,
  title,
  bottomElement,
  children,
  footer,
}: Topic & { title: string; bottomElement?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const frame = useFloatingBar();
  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <AppBar
          title={title}
          showBack
          bottomElement={bottomElement}
          rightElement={
            <BarIcon
              icon={ExternalLink}
              label="Open browser"
              onPress={() => open(docsPageUrl(articlePath(topic, language)))}
            />
          }
        />
      }
    >
      <View style={{ flex: 1, paddingBottom: frame.insets.bottom }}>
        {children}
        {footer}
      </View>
    </FloatingBarPage>
  );
}

export function LegalPage({ topic, title }: { topic: LegalArticle; title: string }) {
  const [language, setLanguage] = useState(initialLanguage);
  return (
    <ArticleScreen title={title} topic={topic} language={language}>
      <ArticleBody topic={topic} language={language} onLanguage={setLanguage} />
    </ArticleScreen>
  );
}

export function ArticleBody(props: Document) {
  const [attempt, setAttempt] = useState(0);
  return (
    <ArticleAttempt
      key={props.topic + ':' + props.language + ':' + attempt}
      {...props}
      retry={() => setAttempt((n) => n + 1)}
    />
  );
}

type LoadState = 'loading' | 'slow' | 'failed' | { body: string };
function ArticleAttempt({ topic, language, onLanguage, retry }: Document & { retry: () => void }) {
  const c = useDesign();
  const markdownStyle = useMarkdownStyle(topic === 'terms' || topic === 'privacy' ? 'article' : 'guide');
  const gutter = usePageGutter();
  const [state, setState] = useState<LoadState>('loading');
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => setState('slow'), 4000);
    const finish = (next: LoadState) => {
      clearTimeout(timer);
      if (live) setState(next);
    };
    void readArticle(topic, language).then(
      (body) => finish({ body }),
      () => finish('failed'),
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [topic, language]);

  if (typeof state === 'string') {
    return (
      <ScrollView
        contentContainerStyle={{
          flexGrow: 1,
          alignItems: 'center',
          justifyContent: 'center',
          gap: t.layout.field,
          padding: gutter,
        }}
      >
        {state === 'failed' ? (
          <>
            <Copy size="heading" accessibilityRole="alert" style={{ textAlign: 'center' }}>
              Couldn’t load this page
            </Copy>
            <Action kind="primary" onPress={retry}>
              Retry
            </Action>
          </>
        ) : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
            <RotatingSpinner size="sm" preset="subtle" />
            <Copy muted accessibilityLiveRegion="polite">
              {state === 'slow' ? 'Taking longer than usual…' : 'Loading…'}
            </Copy>
          </View>
        )}
      </ScrollView>
    );
  }
  return (
    <ScrollView
      testID={'article-' + topic}
      contentContainerStyle={{ paddingHorizontal: gutter, paddingTop: t.layout.rowY, paddingBottom: t.layout.field }}
    >
      <EnrichedMarkdownText
        markdown={state.body}
        flavor="github"
        md4cFlags={md4cFlags}
        markdownStyle={markdownStyle}
        containerStyle={{ width: '100%' }}
        onLinkPress={openLink}
        selectable
      />
      <View
        style={{
          flexWrap: 'wrap',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: t.layout.related,
          borderTopColor: c.line,
          borderTopWidth: 1,
          paddingTop: t.layout.label,
        }}
      >
        <Action testID="article-language" kind="text" onPress={() => onLanguage(language === 'zh' ? 'en' : 'zh')}>
          {language === 'zh' ? 'Read in English' : '简体中文'}
        </Action>
        <Action
          testID="article-open"
          kind="text"
          icon={ArrowUpRight}
          onPress={() => open(docsPageUrl(articlePath(topic, language)))}
        >
          Open browser
        </Action>
      </View>
    </ScrollView>
  );
}
