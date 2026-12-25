/**
 * Layout and order rules for the Run page's prompt fields.
 * Every multiline string field is one `PromptField`; these are the parts that don't need React.
 */

/** A resting field fits its text between these many lines; longer text can scroll or open full height. */
export const RESTING_LINES = { min: 2, max: 6 } as const;

export interface RestingLines {
  /** Lines the text takes at the resting type size. */
  total: number;
  /** Lines the field shows. */
  shown: number;
  /** Lines past the cap, for "+N lines"; 0 when the text fits. */
  hidden: number;
}

/**
 * How many lines a resting field shows for text whose input reports `contentHeight` (the content size,
 * vertical padding included) at `lineHeight` per line.
 */
export function restingLines(
  contentHeight: number,
  lineHeight: number,
  paddingY: number,
  cap: number = RESTING_LINES.max,
): RestingLines {
  const textHeight = Math.max(0, contentHeight - 2 * paddingY);
  const total = lineHeight > 0 ? Math.max(1, Math.round(textHeight / lineHeight)) : 1;
  const shown = Math.min(cap, Math.max(RESTING_LINES.min, total));
  return { total, shown, hidden: Math.max(0, total - shown) };
}

/** "1 more line", "12 more lines". */
export function moreLinesLabel(hidden: number): string {
  return `${hidden} more ${hidden === 1 ? 'line' : 'lines'}`;
}

export interface PromptFieldPosition {
  /** 1-based, as "1 / 2" reads it; 0 when the field isn't in the order. */
  index: number;
  count: number;
  previous?: string;
  next?: string;
}

/** Where `key` sits among `order`, and its neighbours; none past either end. */
export function promptFieldPosition(order: readonly string[], key: string): PromptFieldPosition {
  const at = order.indexOf(key);
  if (at === -1) return { index: 0, count: order.length };
  return {
    index: at + 1,
    count: order.length,
    previous: at > 0 ? order[at - 1] : undefined,
    next: at < order.length - 1 ? order[at + 1] : undefined,
  };
}

/** The registry key of one field: a node id (`12:3` nested) and its input. */
export function promptFieldKey(nodeId: string, input: string): string {
  return `${nodeId}\n${input}`;
}
