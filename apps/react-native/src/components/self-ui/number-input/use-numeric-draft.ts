import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState } from 'react';

/** Each Run workspace owns its pending edits. A sheet with explicit Apply / Cancel owns its own draft. */
export const NumericDraftContext = createContext<{
  pending: Set<() => void>;
  isCurrent: (inputKey?: string) => boolean;
  stagedValue?: (key?: string) => unknown;
} | null>(null);

interface NumericDraft {
  value: number;
  inputKey?: string;
  parse: (text: string) => number | null;
  commit: (next: number) => void;
  autoSave?: boolean;
}

/**
 * A keyboard dismissal doesn't synchronously deliver blur. Keep the last keystroke available
 * to the submit handler and to layout cleanup, including changes batched with navigation.
 */
export function useNumericDraft({ value, inputKey, parse, commit, autoSave = true }: NumericDraft) {
  const editor = useContext(NumericDraftContext);
  const scope = autoSave ? editor : null;
  const latest = useRef({ value, inputKey, parse, commit, scope });
  const mounted = useRef(false);
  const beforeTyping = useRef<unknown>(undefined);
  const pending = useRef<string | null>(null);
  const [text, setText] = useState<string | null>(null);

  const finish = useCallback(function finish(save = true) {
    const raw = pending.current;
    if (raw === null) return;
    const target = latest.current;
    // Consume the edit before calling the store: blur, Return and cleanup can all fire.
    pending.current = null;
    target.scope?.pending.delete(finish);
    if (mounted.current) setText(null);
    if (!save || (target.scope && !target.scope.isCurrent(target.inputKey))) return;
    // Reset / roll can have already replaced the same field synchronously, before
    // React rendered the new props or the keyboard sent its trailing blur.
    if (!Object.is(beforeTyping.current, target.scope?.stagedValue?.(target.inputKey))) return;
    const next = target.parse(raw);
    if (next !== null && next !== target.value) target.commit(next);
  }, []);

  useLayoutEffect(() => {
    // An explicit reset, a new random seed or an outside edit wins over an older draft.
    if (latest.current.value !== value || latest.current.inputKey !== inputKey) finish(false);
    latest.current = { value, inputKey, parse, commit, scope };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      finish(autoSave);
    };
  }, [autoSave, finish]);

  const change = (raw: string) => {
    if (!mounted.current) return;
    if (pending.current === null) beforeTyping.current = scope?.stagedValue?.(inputKey);
    pending.current = raw;
    scope?.pending.add(finish);
    setText(raw);
  };
  const read = () => (pending.current === null ? null : parse(pending.current));
  return { text, change, read, flush: () => finish(), cancel: () => finish(false) };
}
