import { AppBar } from '@/components/layout/app-bar';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { EmptyState } from '@/components/self-ui/empty-state';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { designTokens as t } from '@/constants/design-tokens';
import { History, Trash2, Workflow } from '@/constants/icons';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { WorkflowAsset } from '@/features/workflow/types';
import { usePageGutter } from '@/hooks/use-device-layout';
import {
  HistoryItem,
  SavedIdentity,
  SavedNodesSheet,
  historyCaption,
} from '@/features/workflow/components/history-item';
import { Copy } from '@/components/ui/design-system/primitives';
import { ItemRow } from '@/components/ui/design-system/sheet-content';
import { formatCount } from '@/utils/format';
import { showToast } from '@/utils/toast';
import { useMemo, useState, useRef } from 'react';
import { FlatList, Keyboard, View } from 'react-native';
import {
  historyConnectionNames,
  historyRemovalIsCurrent,
  historyRows,
  historyOrdinals,
  searchHistory,
  type HistoryRow,
} from '@/features/workflow/utils/history-workflows';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { indicatorInsets } from '@/hooks/use-floating-insets';

const nodeCount = (asset: WorkflowAsset) => Object.keys(asset.data).length;

/**
 * Every workflow this device keeps: ones added or run on any server, including
 * ones since removed from a server's list. The Add workflow sheet's "From
 * History" picks from the same set.
 */
export default function HistoryWorkflows() {
  const gutter = usePageGutter();
  const deleting = useRef(false);
  const frame = useFloatingBar();
  const assets = useWorkflowStore((state) => state.assets);
  const bindings = useWorkflowStore((state) => state.bindings);
  const servers = useServersStore((state) => state.servers);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<string>();
  const [confirming, setConfirming] = useState<HistoryRow>();
  const [allNodes, setAllNodes] = useState(false);

  const rows = useMemo(() => historyRows({ assets, bindings }, servers), [assets, bindings, servers]);
  const visible = useMemo(() => searchHistory(rows, query), [query, rows]);
  const open = rows.find((row) => row.asset.id === openId);

  const ordinals = useMemo(() => historyOrdinals(rows.map((row) => row.asset)), [rows]);
  const meta = (row: HistoryRow, full = true) =>
    historyCaption(row.asset, historyConnectionNames(row.servers), ordinals.get(row.asset.id), full);
  const close = () => {
    setConfirming(undefined);
    setOpenId(undefined);
    setAllNodes(false);
  };
  const remove = async () => {
    if (deleting.current || !confirming || confirming.asset.id !== openId) return;
    const current = useWorkflowStore.getState();
    if (!historyRemovalIsCurrent(confirming, current)) {
      setConfirming(undefined);
      showToast.error('Workflow changed', 'Review the workflow and its servers before deleting it.');
      return;
    }
    deleting.current = true;
    setConfirming(undefined);
    try {
      await current.removeAsset(confirming.asset.id);
      // A slow write can finish after the user has navigated to another row.
      setOpenId((id) => (id === confirming.asset.id ? undefined : id));
      showToast.success('Workflow deleted from history');
    } catch {
      showToast.error('Could not delete workflow', 'Your saved copy is still in history.');
    } finally {
      deleting.current = false;
    }
  };

  return (
    <FloatingBarPage
      frame={frame}
      bar={
        <AppBar
          title="Workflow history"
          showBack
          bottomElement={
            rows.length > 0 && (
              <BottomSheetProvider isInSheet={false}>
                <SearchField label="Search workflow history" value={query} onChange={setQuery} />
              </BottomSheetProvider>
            )
          }
        />
      }
    >
      {rows.length ? (
        <FlatList
          testID="history-workflow-list"
          data={visible}
          keyExtractor={({ asset }) => asset.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          {...indicatorInsets(frame.insets)}
          contentContainerStyle={{
            paddingHorizontal: gutter,
            paddingTop: frame.insets.top,
            paddingBottom: t.layout.section + frame.insets.bottom,
          }}
          ListEmptyComponent={<SearchNoMatch things="workflows" query={query} onClear={() => setQuery('')} />}
          renderItem={({ item }) => (
            <HistoryItem
              asset={item.asset}
              meta={meta(item)}
              onPress={() => {
                Keyboard.dismiss();
                setConfirming(undefined);
                setAllNodes(false);
                setOpenId(item.asset.id);
              }}
            />
          )}
        />
      ) : (
        // Centred in the page below the bar.
        <View style={{ flex: 1, paddingTop: frame.insets.top }}>
          <EmptyState testID="history-empty" align="center" icon={History} title="No workflow history">
            Every workflow you add or run on a server is kept here to reuse.
          </EmptyState>
        </View>
      )}

      <Sheet open={!!open} onClose={close} title="Saved workflow">
        {open && (
          <>
            <SavedIdentity asset={open.asset} meta={meta(open)} large />
            <View style={{ paddingBottom: t.layout.related }}>
              <ItemRow
                flat
                quiet
                leading={{ icon: Workflow }}
                testID="history-show-nodes"
                title="All nodes"
                chevron
                accessibilityLabel={`All nodes, ${formatCount(nodeCount(open.asset), 'node')}`}
                trailing={
                  <Copy muted size="label">
                    {nodeCount(open.asset)}
                  </Copy>
                }
                onPress={() => setAllNodes(true)}
              />
              <View style={{ marginHorizontal: -t.layout.related }}>
                <SheetOption
                  testID="history-remove"
                  icon={Trash2}
                  destructive
                  label="Delete from history"
                  onPress={() => setConfirming(open)}
                />
              </View>
            </View>
          </>
        )}
      </Sheet>
      {open && (
        <SavedNodesSheet
          open={allNodes}
          onClose={() => setAllNodes(false)}
          asset={open.asset}
          meta={meta(open, false)}
        />
      )}
      <ConfirmDialog
        isOpen={!!confirming && confirming.asset.id === open?.asset.id}
        destructive
        onClose={() => setConfirming(undefined)}
        onConfirm={remove}
        title="Delete from history?"
        description={
          !confirming
            ? undefined
            : confirming.servers.length
              ? `“${confirming.asset.name}” will also be removed from ${historyConnectionNames(confirming.servers)}. Generated results in the gallery are kept.`
              : `“${confirming.asset.name}” can no longer be added from history. Generated results in the gallery are kept.`
        }
        confirmText="Delete"
      />
    </FloatingBarPage>
  );
}
