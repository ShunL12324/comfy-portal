import { SearchField } from '@/components/ui/design-system/search-field';
import { SheetHeader } from '@/components/ui/design-system/overlays';
import { useLayoutEffect, useRef, useState } from 'react';
import { useReceipt } from '@/components/ui/design-system/use-receipt';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { Check, RefreshCw } from '@/constants/icons';
import { View, useWindowDimensions } from 'react-native';
import { sheetGutter } from '@/components/ui/design-system/overlay-rules';
import { designTokens as t } from '@/constants/design-tokens';

interface SearchHeaderProps {
  title: string;
  onClose?: () => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  /** Plural noun the search covers: "Search models". */
  searchNoun?: string;
  showSearch?: boolean;
  onRefresh?: () => Promise<void>;
  refreshScope?: object;
  isRefreshing?: boolean;
}

export function SearchHeader({
  title,
  onClose,
  searchQuery,
  onSearchChange,
  searchNoun = 'options',
  showSearch = true,
  onRefresh,
  refreshScope,
  isRefreshing = false,
}: SearchHeaderProps) {
  const c = useDesign();
  const gutter = sheetGutter(useWindowDimensions().width);
  const { receipt, show, clear } = useReceipt();
  const [status, setStatus] = useState<{ scope?: object; busy: boolean; error?: string }>();
  const feedback = status?.scope === refreshScope ? status : undefined;
  const refreshed = feedback && receipt;
  const error = feedback?.error;
  const request = useRef<symbol | undefined>(undefined);
  // A change of server releases only its refresh button. Search focus and
  // query belong to the open sheet, including while a request is pending.
  useLayoutEffect(() => {
    return () => {
      request.current = undefined;
    };
  }, [refreshScope]);
  const refresh = async () => {
    if (!onRefresh || request.current || isRefreshing) return;
    const id = Symbol();
    request.current = id;
    setStatus({ scope: refreshScope, busy: true });
    clear();
    let failure: string | undefined;
    try {
      await onRefresh();
      if (request.current === id) show(true);
    } catch (cause) {
      failure = cause instanceof Error ? cause.message : 'Couldn’t refresh options. Try again.';
    } finally {
      if (request.current === id) {
        request.current = undefined;
        setStatus({ scope: refreshScope, busy: false, error: failure });
      }
    }
  };
  return (
    <View
      testID="selector-header"
      style={{
        paddingHorizontal: gutter,
        paddingBottom: t.layout.rowY,
        gap: t.layout.field,
        flexDirection: 'column',
      }}
    >
      <View testID="selector-title-row">
        <SheetHeader
          title={title}
          onClose={onClose}
          trailing={
            onRefresh && (
              <Action
                kind="text"
                icon={refreshed ? Check : RefreshCw}
                label={refreshed ? 'Options refreshed' : 'Refresh options'}
                loading={feedback?.busy || isRefreshing}
                loadingAnimation="rotate-icon"
                onPress={refresh}
              />
            )
          }
        />
      </View>

      {showSearch && (
        <View testID="selector-search">
          <SearchField
            cancel="never"
            label={searchNoun === 'options' ? 'Search' : `Search ${searchNoun}`}
            value={searchQuery}
            onChange={onSearchChange}
          />
        </View>
      )}
      {error && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
          <Copy accessibilityRole="alert" size="metadata" style={{ flex: 1, color: c.danger }}>
            {error}
          </Copy>
          <Action kind="text" onPress={refresh}>
            Retry
          </Action>
        </View>
      )}
    </View>
  );
}
