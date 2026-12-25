import React from 'react';
import { FlatListProps } from 'react-native';

export interface SelectorOption {
  value: string;
  label: string;
  /** Compact title when label also carries the spoken ordinal and node. */
  displayLabel?: string;
  description?: string;
  /** Optional leading visual, e.g. a provider logo. */
  icon?: React.ReactNode;
  image?: string;
  serverName?: string;
}

export interface SearchableBottomSheetProps {
  isVisible: boolean;
  onClose: () => void;
  onSelect: (value: string) => void;
  title: string;
  options: SelectorOption[];
  listFooter?: React.ReactElement;
  value?: string;
  /** Plural noun the search covers, for its placeholder and no-match line: "models". Defaults to "options". */
  searchNoun?: string;
  showSearch?: boolean;
  showRefreshButton?: boolean;
  onRefresh?: () => Promise<void>;
  /** Stable owner for the refresh button while the same picker changes connections. */
  refreshScope?: object;
  isRefreshing?: boolean;
  renderTrigger?: (selectedOption: SelectorOption | undefined) => React.ReactNode;
  renderItem?: (item: SelectorOption, isSelected: boolean) => React.ReactNode;
  /** Shown in place of the list when there is nothing to show. */
  emptyComponent?: React.ReactNode;
  numColumns?: number;
  /** Passed to the list, for rows that only do work while on screen. Both must stay stable. */
  onViewableItemsChanged?: FlatListProps<SelectorOption>['onViewableItemsChanged'];
  viewabilityConfig?: FlatListProps<SelectorOption>['viewabilityConfig'];
}
