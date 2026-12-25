/**
 * A prompt field keeps its text locally and commits it to the workflow store after a pause, instead of on
 * every keystroke: each commit clones the input and the persisted store serialises to AsyncStorage
 *.
 */

/** Pause after the last keystroke before the text is committed. */
export const PROMPT_COMMIT_DELAY = 300;

export interface PromptDraft {
  /** The text changed: commit it after the pause, replacing any commit still waiting. */
  change(text: string): void;
  /** Commit the waiting text now (blur, unmount, Generate). */
  flush(): void;
  /** Drop the waiting text without committing it. */
  cancel(): void;
  readonly pending: boolean;
}

const waiting = new Set<PromptDraft>();

/** `commit` is read when the commit happens, so a component can keep it current in a ref. */
export function createPromptDraft(
  commit: { current: (text: string) => void },
  delay = PROMPT_COMMIT_DELAY,
): PromptDraft {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let text: string | null = null;

  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    text = null;
    waiting.delete(draft);
  };

  const draft: PromptDraft = {
    change(next) {
      if (timer) clearTimeout(timer);
      text = next;
      waiting.add(draft);
      timer = setTimeout(() => draft.flush(), delay);
    },
    flush() {
      if (text === null) return;
      const next = text;
      clear();
      commit.current(next);
    },
    cancel: clear,
    get pending() {
      return text !== null;
    },
  };
  return draft;
}

/** Commit every waiting prompt now, so a run reads what is on screen. */
export function flushPromptDrafts() {
  for (const draft of [...waiting]) draft.flush();
}
