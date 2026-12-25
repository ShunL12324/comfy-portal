import { PROMPT_COMMIT_DELAY, createPromptDraft, flushPromptDrafts } from '@/features/comfy-node/utils/prompt-draft';

describe('createPromptDraft', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('commits once, after the pause that follows the last keystroke', () => {
    const commit = jest.fn();
    const draft = createPromptDraft({ current: commit });
    draft.change('a');
    jest.advanceTimersByTime(PROMPT_COMMIT_DELAY - 1);
    draft.change('ab');
    jest.advanceTimersByTime(PROMPT_COMMIT_DELAY - 1);
    draft.change('abc');
    expect(commit).not.toHaveBeenCalled();
    expect(draft.pending).toBe(true);
    jest.advanceTimersByTime(PROMPT_COMMIT_DELAY);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledWith('abc');
    expect(draft.pending).toBe(false);
  });

  it('flushes the waiting text at once, then has nothing left to commit', () => {
    const commit = jest.fn();
    const draft = createPromptDraft({ current: commit });
    draft.change('fog');
    draft.flush();
    expect(commit).toHaveBeenCalledWith('fog');
    jest.advanceTimersByTime(PROMPT_COMMIT_DELAY * 2);
    draft.flush();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('commits an empty prompt', () => {
    const commit = jest.fn();
    const draft = createPromptDraft({ current: commit });
    draft.change('');
    draft.flush();
    expect(commit).toHaveBeenCalledWith('');
  });

  it('drops the waiting text on cancel', () => {
    const commit = jest.fn();
    const draft = createPromptDraft({ current: commit });
    draft.change('typo');
    draft.cancel();
    jest.advanceTimersByTime(PROMPT_COMMIT_DELAY);
    draft.flush();
    expect(commit).not.toHaveBeenCalled();
  });

  it('honours a custom delay', () => {
    const commit = jest.fn();
    const draft = createPromptDraft({ current: commit }, 50);
    draft.change('x');
    jest.advanceTimersByTime(50);
    expect(commit).toHaveBeenCalledWith('x');
  });
});

describe('flushPromptDrafts', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('commits every waiting field, so Generate reads what is on screen', () => {
    const positive = jest.fn();
    const negative = jest.fn();
    const idle = jest.fn();
    createPromptDraft({ current: positive }).change('lighthouse at dusk');
    createPromptDraft({ current: negative }).change('blurry');
    createPromptDraft({ current: idle });
    flushPromptDrafts();
    expect(positive).toHaveBeenCalledWith('lighthouse at dusk');
    expect(negative).toHaveBeenCalledWith('blurry');
    expect(idle).not.toHaveBeenCalled();
    jest.advanceTimersByTime(PROMPT_COMMIT_DELAY);
    expect(positive).toHaveBeenCalledTimes(1);
  });
});
