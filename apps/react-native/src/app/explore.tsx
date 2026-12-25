import { useMemo, useState } from 'react';
import { Keyboard, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { useNavigation } from 'expo-router/react-navigation';
import Animated from 'react-native-reanimated';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { EmptyState } from '@/components/self-ui/empty-state';
import { useRowTransitions } from '@/components/ui/design-system/motion';
import { Action, Copy, Segments, Row } from '@/components/ui/design-system/primitives';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { designTokens as t } from '@/constants/design-tokens';
import { Film, ImageIcon, Layers, Plus, Search, X } from '@/constants/icons';
import { useEnvironmentList } from '@/features/cloud/hooks/use-environment-list';
import { EnvironmentMenu } from '@/features/cloud/components/environment-menu';
import { EnvironmentReadState } from '@/features/cloud/components/environment-read-state';
import { EnvironmentRow, grouped } from '@/features/cloud/components/environment-row';
import { useEnvironmentStore, useEnvironmentsHydrated } from '@/features/cloud/stores/environment-store';
import { indicatorInsets } from '@/hooks/use-floating-insets';

export default function EnvironmentsScreen() {
  const frame = useFloatingBar();
  const { width, height, fontScale } = useWindowDimensions();
  // With two tools, keep a full-width line for a narrow window or larger text.
  const separateTitle = width / fontScale < t.navigation.compactWidth;
  const short = height / fontScale <= t.navigation.shortWindow;
  const router = useRouter();
  const navigation = useNavigation();
  const hydrated = useEnvironmentsHydrated();
  const environments = useEnvironmentStore((state) => state.environments);
  const favorites = useEnvironmentStore((state) => state.favorites);
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [menu, setMenu] = useState<{ id?: string }>();
  const { layout } = useRowTransitions();
  const needle = query.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!hydrated) return [];
    const matches = needle
      ? environments.filter(({ name, description }) => (name + ' ' + description).toLowerCase().includes(needle))
      : environments;
    const visible = onlyFavorites ? matches.filter(({ id }) => favorites.includes(id)) : matches;
    return [
      ...grouped(
        'Saved',
        visible.filter((item) => !item.exampleId),
      ),
      ...grouped(
        'Examples',
        visible.filter((item) => item.exampleId),
      ),
    ];
  }, [environments, favorites, hydrated, needle, onlyFavorites]);
  const list = useEnvironmentList<(typeof rows)[number]>(searching, (onlyFavorites ? 'favorites:' : '') + needle);
  const endSearch = () => {
    Keyboard.dismiss();
    setQuery('');
    setOnlyFavorites(false);
    setSearching(false);
  };
  const open = (id: string) => {
    Keyboard.dismiss();
    router.push({ pathname: '/templates/[id]', params: { id } });
  };
  const options = (id?: string) => {
    Keyboard.dismiss();
    setMenu({ id });
  };
  const start = (
    <EmptyState
      testID="environments-empty"
      icon={Layers}
      title="No saved environments"
      align="message"
      action={
        <Row style={{ gap: t.layout.related, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Action kind="text" onPress={() => options()}>
            New environment
          </Action>
          <Action
            kind="text"
            onPress={() => router.push({ pathname: '/agent', params: { task: 'create-environment' } })}
          >
            Ask assistant
          </Action>
        </Row>
      }
    >
      {environments.length
        ? 'Start with an example or add your own.'
        : 'Save models, extensions and workflows together.'}
    </EmptyState>
  );
  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <AppBar
          centerTitle
          title="Environments"
          titleElement={separateTitle || (short && searching) ? <View /> : undefined}
          showBack
          rightElement={
            hydrated && (
              <View style={{ flexDirection: 'row', gap: t.layout.related }}>
                {hydrated && (!!environments.length || searching) && (
                  <Action
                    testID="environments-search"
                    icon={searching ? X : Search}
                    label={searching ? 'Close search' : 'Search environments'}
                    onPress={searching ? endSearch : () => setSearching(true)}
                  />
                )}
                <Action
                  testID="environment-add"
                  icon={Plus}
                  label="Add environment"
                  disabled={!hydrated}
                  onPress={() => options()}
                />
              </View>
            )
          }
          bottomElement={
            (separateTitle || searching) && (
              <View style={{ gap: t.layout.related }}>
                {separateTitle && !(short && searching) && (
                  <Copy size="heading" accessibilityRole="header" style={{ fontFamily: t.font.titleSemibold }}>
                    Environments
                  </Copy>
                )}
                {searching && (
                  <SearchField
                    label="Search environments"
                    autoFocus
                    value={query}
                    onChange={setQuery}
                    cancel="never"
                    onCancel={endSearch}
                  />
                )}
                {searching && (
                  <Segments
                    label="Environments"
                    options={['All', 'Favorites']}
                    value={onlyFavorites ? 'Favorites' : 'All'}
                    onChange={(value) => {
                      Keyboard.dismiss();
                      setOnlyFavorites(value === 'Favorites');
                    }}
                  />
                )}
              </View>
            )
          }
        />
      }
    >
      <Animated.FlatList
        {...list}
        testID="environment-list"
        style={{ flex: 1 }}
        data={rows}
        keyExtractor={({ item }) => item.id}
        itemLayoutAnimation={searching ? undefined : layout}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        {...indicatorInsets(frame.insets)}
        contentContainerStyle={{
          flexGrow: 1,
          paddingHorizontal: t.layout.gutter,
          paddingTop: frame.insets.top,
          paddingBottom: frame.insets.bottom + t.layout.inset,
        }}
        ListHeaderComponent={!needle && !onlyFavorites && rows[0]?.item.exampleId ? start : undefined}
        renderItem={({ item: { item, heading, last } }) => (
          <EnvironmentRow
            testID="environment-card"
            library
            favorite={favorites.includes(item.id)}
            heading={heading}
            last={last}
            name={item.name}
            label={
              'Open ' +
              item.name +
              (item.exampleId ? ' · Example' : '') +
              (favorites.includes(item.id) ? ' · Favorite' : '')
            }
            icon={!item.exampleId ? Layers : item.exampleId.includes('video') ? Film : ImageIcon}
            onPress={() => open(item.id)}
            onLongPress={() => options(item.id)}
          />
        )}
        ListEmptyComponent={
          !hydrated ? (
            <EnvironmentReadState />
          ) : !environments.length ? (
            start
          ) : !needle && onlyFavorites ? (
            <EmptyState
              align="center"
              title="No favorites yet"
              icon={Search}
              action={
                <Action kind="text" onPress={() => setOnlyFavorites(false)}>
                  Show all
                </Action>
              }
            />
          ) : (
            <SearchNoMatch
              centered
              testID="environments-no-match"
              things="environments"
              query={query}
              actionLabel="Show all"
              onClear={() => {
                Keyboard.dismiss();
                setQuery('');
                setOnlyFavorites(false);
              }}
            />
          )
        }
      />
      {menu && (
        <EnvironmentMenu
          id={menu.id}
          onClose={() => setMenu(undefined)}
          onDeleted={() => setQuery('')}
          onCreated={(id) => {
            if (navigation.isFocused()) {
              endSearch();
              open(id);
            }
          }}
        />
      )}
    </FloatingBarPage>
  );
}
