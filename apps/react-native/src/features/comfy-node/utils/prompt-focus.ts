import { promptFieldKey, promptFieldPosition } from './prompt-field';

export type PromptPart = {
  nodeId: string;
  input: string;
  title: string;
  read: () => string;
  commit: (text: string) => void;
};
type Selection = { start: number; end: number };

/** A sheet owns its own copy of just this node's visible text inputs.
 * Done hands the changed paragraphs back to the enclosing node draft.
 * The node's Apply remains the only write to the actual workflow. */
export function createPromptFocus(fields: readonly PromptPart[], nodeId: string, input: string) {
  const parts = fields.filter((part) => part.nodeId === nodeId);
  const order = parts.map((part) => promptFieldKey(part.nodeId, part.input));
  const original = parts.map((part) => part.read());
  const text = [...original];
  const cursors = new Map<number, Selection>();
  let index = order.indexOf(promptFieldKey(nodeId, input));
  if (index < 0) return null;
  let closed = false;
  const changed = () => text.some((value, i) => value !== original[i]);
  const state = () => ({
    ...promptFieldPosition(order, order[index]),
    title: parts[index].title,
    text: text[index],
    changed: text[index] !== original[index],
    selection: cursors.get(index),
    dirty: changed(),
  });
  return {
    state,
    change(value: string) {
      if (!closed) text[index] = value;
    },
    select(selection: Selection) {
      if (!closed) cursors.set(index, selection);
    },
    move(direction: -1 | 1) {
      if (!closed && parts[index + direction]) index += direction;
    },
    reset() {
      if (!closed) {
        text[index] = original[index];
        cursors.delete(index);
      }
    },
    cancel() {
      closed = true;
    },
    done() {
      if (closed) return false;
      // Re-check every target before committing any paragraph.
      if (parts.some((part, i) => part.read() !== original[i])) return false;
      closed = true;
      parts.forEach((part, i) => {
        if (text[i] !== original[i]) part.commit(text[i]);
      });
      return true;
    },
  };
}

export type PromptSession = NonNullable<ReturnType<typeof createPromptFocus>>;
