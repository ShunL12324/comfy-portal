import { AdaptiveFlatList } from '@/components/self-ui/adaptive-sheet-components';
import { ThemedBottomSheetModal } from '@/components/self-ui/themed-bottom-sheet-modal';
import { useSheetPresence } from '@/components/ui/design-system/use-sheet-presence';
import { useDesign } from '@/components/ui/design-system/primitives';
import { SearchNoMatch } from '@/components/ui/design-system/search-field';
import { BottomSheetModal } from '@gorhom/bottom-sheet';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { type FlatList, StyleSheet, Keyboard, type ListRenderItem, View } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';
import { SearchableBottomSheetProps, SelectorOption } from '../types';
import { sheetGutter, tallSheetHeight } from '@/components/ui/design-system/overlay-rules';
import { useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Item } from './item';
import { SearchHeader } from './search-header';

function Separator() {
  const c = useDesign();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.subtle }} />;
}

export const SearchableBottomSheet = forwardRef<BottomSheetModal, SearchableBottomSheetProps>(
  function SearchableBottomSheet(
    {
      isVisible,
      onClose,
      onSelect,
      title,
      options,
      listFooter,
      value,
      searchNoun = 'options',
      showSearch = true,
      showRefreshButton = false,
      onRefresh,
      refreshScope,
      isRefreshing = false,
      renderTrigger,
      renderItem,
      emptyComponent,
      numColumns = 1,
      onViewableItemsChanged,
      viewabilityConfig,
    },
    ref,
  ) {
    const [searchQuery, setSearchQuery] = useState('');
    const results = useRef<FlatList<SelectorOption>>(null);
    const handleSearch = useCallback((query: string) => {
      setSearchQuery(query);
      results.current?.scrollToOffset({ offset: 0, animated: false });
    }, []);
    const [listWidth, setListWidth] = useState(0);
    const { width, height } = useWindowDimensions();
    const gutter = sheetGutter(width);
    const { top, bottom } = useSafeAreaInsets();
    const detents = useMemo(() => [tallSheetHeight(height, top)], [height, top]);
    const columnWidth = (listWidth - gutter * 2 - t.layout.list * (numColumns - 1)) / numColumns;
    const bottomSheetRef = useRef<BottomSheetModal>(null);
    const presented = useRef(false);
    const { mounted, finishDismissal } = useSheetPresence(isVisible);
    const closing = useRef(false);
    useEffect(() => {
      if (isVisible) {
        closing.current = false;
        presented.current = true;
        bottomSheetRef.current?.present();
      } else if (presented.current) {
        presented.current = false;
        // close() can be reversed by a new present(). dismiss() force-closes even if reopened.
        bottomSheetRef.current?.close();
      }
    }, [isVisible]);
    const handleDismiss = useCallback(() => {
      if (!finishDismissal()) return;
      setSearchQuery('');
      const nativeDismissal = presented.current;
      presented.current = false;
      if (nativeDismissal) onClose();
    }, [finishDismissal, onClose]);

    // Forward ref to parent
    useImperativeHandle(ref, () => bottomSheetRef.current!);

    // Workaround: manually restore position when keyboard hides
    // https://github.com/gorhom/react-native-bottom-sheet/issues/1894
    // Guard with isVisible to prevent conflicts with other BottomSheets.
    useEffect(() => {
      if (!isVisible) return;
      const hideSubscription = Keyboard.addListener('keyboardWillHide', () => {
        if (presented.current && !closing.current) bottomSheetRef.current?.snapToIndex(0);
      });
      return () => hideSubscription.remove();
    }, [isVisible]);

    const filteredOptions = useMemo(() => {
      if (!mounted) return [];
      const query = showSearch ? searchQuery.trim().toLowerCase() : '';
      if (!query) return options;
      return options.filter(
        (option) =>
          option.label.toLowerCase().includes(query) ||
          (option.value !== option.label && option.value.toLowerCase().includes(query)),
      );
    }, [mounted, options, searchQuery, showSearch]);

    const defaultRenderItem: ListRenderItem<SelectorOption> = useCallback(
      ({ item }) => <Item item={item} isSelected={item.value === value} onSelect={onSelect} />,
      [value, onSelect],
    );

    const selectedOption = renderTrigger ? options.find((option) => option.value === value) : undefined;

    return (
      <>
        {renderTrigger?.(selectedOption)}
        {mounted ? (
          <ThemedBottomSheetModal
            ref={bottomSheetRef}
            stackBehavior="push"
            snapPoints={detents}
            index={0}
            enableDynamicSizing={false}
            enablePanDownToClose
            onAnimate={(_, to) => {
              closing.current = to < 0;
            }}
            onDismiss={handleDismiss}
            keyboardBehavior="interactive"
            keyboardBlurBehavior="restore"
          >
            <SearchHeader
              onClose={onClose}
              title={title}
              searchQuery={searchQuery}
              onSearchChange={handleSearch}
              searchNoun={searchNoun}
              showSearch={showSearch}
              onRefresh={showRefreshButton ? onRefresh : undefined}
              refreshScope={refreshScope}
              isRefreshing={isVisible && isRefreshing}
            />
            <AdaptiveFlatList
              ref={results}
              testID="selector-options"
              onLayout={(event) => setListWidth(event.nativeEvent.layout.width)}
              data={filteredOptions}
              keyExtractor={(item: SelectorOption) => item.value}
              renderItem={
                renderItem
                  ? ({ item }: { item: SelectorOption }) =>
                      numColumns > 1 ? (
                        <View style={listWidth ? { width: columnWidth } : { flex: 1 }}>
                          {renderItem(item, item.value === value)}
                        </View>
                      ) : (
                        React.createElement(React.Fragment, null, renderItem(item, item.value === value))
                      )
                  : defaultRenderItem
              }
              numColumns={numColumns}
              ItemSeparatorComponent={numColumns === 1 ? Separator : undefined}
              ListFooterComponent={listFooter}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              onViewableItemsChanged={onViewableItemsChanged}
              viewabilityConfig={viewabilityConfig}
              ListEmptyComponent={
                options.length > 0 ? (
                  <SearchNoMatch things={searchNoun} query={searchQuery} onClear={() => handleSearch('')} />
                ) : emptyComponent ? (
                  // FlatList injects an RN style array into its empty root. Keep
                  // that root native even when the supplied content is a web stack.
                  <View style={{ flex: 1 }}>{emptyComponent}</View>
                ) : undefined
              }
              columnWrapperStyle={numColumns > 1 ? { gap: t.layout.list } : undefined}
              contentContainerStyle={{
                flexGrow: 1,
                paddingBottom: Math.max(t.layout.section, bottom + t.layout.related),
                paddingHorizontal: gutter,
                gap: numColumns === 1 ? 0 : t.layout.list,
              }}
            />
          </ThemedBottomSheetModal>
        ) : null}
      </>
    );
  },
);
