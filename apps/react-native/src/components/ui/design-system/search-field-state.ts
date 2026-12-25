/**
 * When a search field shows its Cancel:
 * - `auto`: as iOS's search bar does, on iOS only, while the search is active (focused, or holding text after
 *   the keyboard went away). Android keeps Material's field: the clear button, and Back closes the keyboard.
 * - `always`: a search that is a mode of its own (the gallery search), on every platform; Cancel ends it.
 * - `never`: no Cancel.
 */
export type SearchCancelMode = 'auto' | 'always' | 'never';

export interface SearchChromeInput {
  value: string;
  focused: boolean;
  disabled?: boolean;
  cancel: SearchCancelMode;
  platform: string;
}

/** What a search field draws beside its text: the clear (ⓧ) while there is text, Cancel per its mode. */
export function searchChrome({ value, focused, disabled = false, cancel, platform }: SearchChromeInput) {
  const active = focused || value.length > 0;
  return {
    showClear: !disabled && value.length > 0,
    showCancel: !disabled && (cancel === 'always' || (cancel === 'auto' && platform === 'ios' && active)),
  };
}

/** The no-match line: names the query when there is one, else the filter left nothing. */
export function noMatchLine(things: string, query: string) {
  const needle = query.trim();
  return needle ? `No ${things} match “${needle}”` : `No matching ${things}`;
}
