import { AddServerModal, type AddServerModalRef } from '@/features/server/components/add-server-modal';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useStudioStore } from '@/features/workflow/stores/studio-store';
import { designTokens as t } from '@/constants/design-tokens';
import { MessageCircle } from '@/constants/icons';
import { router } from 'expo-router';
import { ArticleScreen, ArticleBody, initialLanguage } from '@/components/common/article-page';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { Segments, Action } from '@/components/ui/design-system/primitives';
import { type GuideTopic } from '@/utils/docs-url';
import { useState, useRef } from 'react';
import { useWindowDimensions, View } from 'react-native';
import { TabView } from 'react-native-tab-view';

const topics: { key: GuideTopic; title: string }[] = [
  { key: 'local', title: 'Local' },
  { key: 'remote', title: 'Remote' },
  { key: 'runpod', title: 'RunPod' },
];
const options = topics.map(({ title }) => title);
const title = 'Connection guide';

export default function GuideScreen() {
  const reduced = useMotionReduced();
  const { width } = useWindowDimensions();
  const [index, setIndex] = useState(0);
  const [language, setLanguage] = useState(initialLanguage);
  const add = useRef<AddServerModalRef>(null);
  const gutter = usePageGutter();
  return (
    <ArticleScreen
      title={title}
      topic={topics[index].key}
      language={language}
      footer={
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: t.layout.field,
            paddingHorizontal: gutter,
            paddingVertical: t.layout.related,
          }}
        >
          <Action
            label="Ask assistant"
            kind="secondary"
            icon={MessageCircle}
            testID="guide-assistant"
            onPress={() => router.push({ pathname: '/agent', params: { task: 'connect' } })}
          />
          <View style={{ flex: 1 }}>
            <Action kind="primary" fill testID="guide-add" onPress={() => add.current?.present()}>
              Add connection
            </Action>
          </View>
          <AddServerModal
            ref={add}
            onAdded={(id) => {
              useStudioStore.getState().select(id);
              router.dismissTo('/');
            }}
          />
        </View>
      }
      bottomElement={
        <Segments
          options={options}
          label="Server type"
          value={options[index]}
          onChange={(value) => setIndex(options.indexOf(value))}
        />
      }
    >
      <TabView
        lazy
        animationEnabled={!reduced}
        navigationState={{ index, routes: topics }}
        renderScene={({ route }) => <ArticleBody topic={route.key} language={language} onLanguage={setLanguage} />}
        onIndexChange={setIndex}
        initialLayout={{ width }}
        renderTabBar={() => null}
      />
    </ArticleScreen>
  );
}
