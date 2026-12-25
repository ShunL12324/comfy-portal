import React from 'react';

export interface OptionSelectorProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: {
    value: T;
    label: string;
    description?: string;
    icon?: React.ReactNode;
  }[];
  title?: string;
  /** The trigger describes one value, the panel names the list of choices. */
  panelTitle?: string;
  inline?: boolean;
  initiallyOpen?: boolean;
  trigger?: (open: () => void) => React.ReactNode;
  showSearch?: boolean;
  allowCustom?: boolean;
  searchNoun?: string;
  /** A saved value absent from an exhaustive list stays visible until the user chooses a replacement. */
  missingLabel?: string;
  emptyComponent?: React.ReactNode;
  onRefresh?: () => Promise<void>;
  isRefreshing?: boolean;
}
