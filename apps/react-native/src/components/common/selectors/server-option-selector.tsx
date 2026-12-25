import { Copy } from '@/components/ui/design-system/primitives';
import { useMemo } from 'react';
import { OptionSelector } from './option-selector';
import type { SelectorOption } from './types';

export interface ServerOptionProps {
  value: string;
  onChange: (value: string) => void;
  /** No schema yet uses the built-ins. An empty server list is authoritative. */
  options?: readonly string[];
}

export function ServerOptionSelector({
  options,
  fallback,
  title,
  searchNoun,
  ...props
}: ServerOptionProps & { fallback: SelectorOption[]; title: string; searchNoun: string }) {
  const choices = useMemo(
    () => (options === undefined ? fallback : Array.from(new Set(options), (value) => ({ value, label: value }))),
    [options, fallback],
  );
  return (
    <OptionSelector
      {...props}
      title={title}
      options={choices}
      showSearch
      searchNoun={searchNoun}
      missingLabel={options === undefined ? undefined : 'Unavailable on this server'}
      emptyComponent={<Copy muted>This server offers no {searchNoun}.</Copy>}
    />
  );
}
