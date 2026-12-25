import { useMemo, useState } from 'react';
import { FlatList, Keyboard, Modal, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { AppBar } from '@/components/layout/app-bar';
import { EmptyState } from '@/components/self-ui/empty-state';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { Action, useDesign } from '@/components/ui/design-system/primitives';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { Notice } from '@/components/ui/design-system/notice';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { designTokens as t } from '@/constants/design-tokens';
import { History } from '@/constants/icons';
import { usePageGutter } from '@/hooks/use-device-layout';
import { formatCount } from '@/utils/format';
import { HistoryItem, historyCaption, SavedNodesSheet } from './history-item';
import { historyOrdinals, checkHistoryPicks } from '../utils/history-workflows';
import type { WorkflowAsset } from '../types';

interface PickerProps {
  assets: WorkflowAsset[];
  sources?: ReadonlyMap<string, string>;
  busy: boolean;
  failed: boolean;
  onBack: () => void;
  onSubmit: (selected: WorkflowAsset[]) => Promise<void>;
}

/** The source sheet stays mounted underneath so that a cancel or successful
 * import returns to the right connection, including on iPad. */
export function HistoryPicker({ assets, sources, busy, failed, onBack, onSubmit }: PickerProps) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const gutter = usePageGutter();
  const [inspect, setInspect] = useState<WorkflowAsset>();
  const [selected, setSelected] = useState<WorkflowAsset[]>([]);
  const [query, setQuery] = useState('');
  const ordinals = useMemo(() => historyOrdinals(assets), [assets]);
  const picked = useMemo(() => checkHistoryPicks(assets, selected), [assets, selected]);
  const stale = selected.length !== picked.length;
  const needle = query.trim().toLowerCase();
  const matches = useMemo(
    () => (needle ? assets.filter((row) => row.name.toLowerCase().includes(needle)) : assets),
    [assets, needle],
  );
  const caption = (row: WorkflowAsset) => historyCaption(row, sources?.get(row.id), ordinals.get(row.id));
  const back = () => {
    if (inspect) setInspect(undefined);
    else if (!busy) onBack();
  };
  return (
    <Modal visible animationType={reduced ? 'none' : 'slide'} presentationStyle="fullScreen" onRequestClose={back}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <SafeAreaProvider>
          <BottomSheetProvider isInSheet={false}>
            <BottomSheetModalProvider>
              <SafeAreaView testID="workflow-history-picker" style={{ flex: 1, backgroundColor: c.paper }}>
                <AppBar
                  showBack
                  title="From history"
                  onBack={back}
                  bottomElement={<SearchField label="Search workflows" value={query} onChange={setQuery} />}
                />
                <FlatList
                  data={matches}
                  extraData={selected}
                  keyExtractor={(row) => row.id}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  automaticallyAdjustKeyboardInsets
                  contentContainerStyle={{
                    flexGrow: 1,
                    paddingHorizontal: gutter,
                    paddingTop: t.layout.field,
                    paddingBottom: t.layout.section,
                  }}
                  renderItem={({ item }) => (
                    <HistoryItem
                      asset={item}
                      meta={caption(item)}
                      checked={picked.includes(item)}
                      disabled={busy}
                      onPress={() => {
                        Keyboard.dismiss();
                        setSelected((current) => {
                          const available = checkHistoryPicks(assets, current);
                          return available.includes(item)
                            ? available.filter((row) => row !== item)
                            : [...available, item];
                        });
                      }}
                      onInfo={() => {
                        Keyboard.dismiss();
                        setInspect(item);
                      }}
                    />
                  )}
                  ListEmptyComponent={
                    assets.length ? (
                      <SearchNoMatch query={query} things="workflows" onClear={() => setQuery('')} />
                    ) : (
                      <View style={{ gap: t.layout.related, marginTop: t.layout.section }}>
                        <EmptyState align="center" icon={History} title="No workflow history">
                          Other saved workflows will appear here.
                        </EmptyState>
                        <Action kind="text" onPress={onBack}>
                          Choose another source
                        </Action>
                      </View>
                    )
                  }
                />
                <View style={{ paddingHorizontal: gutter, paddingVertical: t.layout.field, gap: t.layout.field }}>
                  {stale ? (
                    <Notice title="Selection changed" action={{ label: 'Review', onPress: () => setSelected(picked) }}>
                      Some workflows are no longer available. Review your selection.
                    </Notice>
                  ) : (
                    failed && <Notice title="Could not add workflows">Review your selection and try again.</Notice>
                  )}
                  <Action
                    testID="history-add"
                    kind="primary"
                    fill
                    disabled={!picked.length || busy || stale}
                    loading={busy}
                    onPress={() => onSubmit(picked)}
                  >
                    {picked.length ? `Add ${formatCount(picked.length, 'workflow')}` : 'Add workflows'}
                  </Action>
                </View>
              </SafeAreaView>
              {inspect && (
                <SavedNodesSheet asset={inspect} meta={caption(inspect)} open onClose={() => setInspect(undefined)} />
              )}
            </BottomSheetModalProvider>
          </BottomSheetProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}
