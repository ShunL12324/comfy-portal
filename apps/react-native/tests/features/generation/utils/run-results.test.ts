import {
  movePage,
  followPage,
  resultPages,
  resultSaved,
  resultsFound,
  resultsSettled,
  phaseVerb,
  showsPager,
  type RunResults,
} from '@/features/generation/utils/run-results';

const EMPTY: RunResults = { resultsKey: '', generatedMedia: [], pendingResults: 0 };

test('a run takes the list over when its outputs are found, then fills it in history order', () => {
  const previous: RunResults = { resultsKey: 'old', generatedMedia: ['file:///old.png'], pendingResults: 0 };
  let state = resultsFound(previous, 'run', 3);
  expect(state).toEqual({ resultsKey: 'run', generatedMedia: [], pendingResults: 3 });

  state = resultSaved(state, 'run', 'file:///a.png');
  expect(state).toEqual({ resultsKey: 'run', generatedMedia: ['file:///a.png'], pendingResults: 2 });
  state = resultSaved(state, 'run', 'file:///b.png');
  state = resultSaved(state, 'run', 'file:///c.png');
  expect(state).toEqual({
    resultsKey: 'run',
    generatedMedia: ['file:///a.png', 'file:///b.png', 'file:///c.png'],
    pendingResults: 0,
  });
});

test('a pass with nothing to fetch leaves the previous results up', () => {
  const previous: RunResults = { resultsKey: 'old', generatedMedia: ['file:///old.png'], pendingResults: 0 };
  expect(resultsFound(previous, 'run', 0)).toBe(previous);
});

test('a later pass of the same run keeps what earlier passes showed', () => {
  let state = resultSaved(resultsFound(EMPTY, 'run', 3), 'run', 'file:///a.png');
  state = resultsSettled(state, 'run');
  // Reconciliation retries the two that failed.
  state = resultsFound(state, 'run', 2);
  expect(state).toEqual({ resultsKey: 'run', generatedMedia: ['file:///a.png'], pendingResults: 2 });
});

test('a failed download mid-batch keeps the results that arrived and drops its placeholder at the end', () => {
  // Three outputs: the second fails, so the first and third are saved.
  let state = resultsFound(EMPTY, 'run', 3);
  state = resultSaved(state, 'run', 'file:///a.png');
  state = resultSaved(state, 'run', 'file:///c.png');
  expect(state.pendingResults).toBe(1);
  state = resultsSettled(state, 'run');
  expect(state).toEqual({ resultsKey: 'run', generatedMedia: ['file:///a.png', 'file:///c.png'], pendingResults: 0 });
});

test('updates from a run that lost the list are dropped', () => {
  let state = resultsFound(EMPTY, 'first', 2);
  state = resultsFound(state, 'second', 1);
  const owned = state;
  expect(resultSaved(state, 'first', 'file:///late.png')).toBe(owned);
  expect(resultsSettled(state, 'first')).toBe(owned);
  state = resultSaved(state, 'second', 'file:///b.png');
  expect(state.generatedMedia).toEqual(['file:///b.png']);
});

test('pages are the saved media followed by one placeholder per pending output', () => {
  expect(resultPages(['file:///a.png'], 2)).toEqual([
    { kind: 'media', uri: 'file:///a.png' },
    { kind: 'pending' },
    { kind: 'pending' },
  ]);
  expect(resultPages([], 0)).toEqual([]);
});

test('the page count holds while results arrive, so the pager is never rebuilt mid-run', () => {
  let state = resultsFound(EMPTY, 'run', 3);
  const counts: number[] = [];
  for (const uri of ['file:///a.png', 'file:///b.png', 'file:///c.png']) {
    state = resultSaved(state, 'run', uri);
    counts.push(resultPages(state.generatedMedia, state.pendingResults).length);
  }
  expect(counts).toEqual([3, 3, 3]);
});

test('the current page stays put while results arrive', () => {
  let state = resultSaved(resultsFound(EMPTY, 'run', 3), 'run', 'file:///a.png');
  // The user swipes to the third page, still a placeholder.
  let position = { resultsKey: 'run', index: 2 };
  for (const uri of ['file:///b.png', 'file:///c.png']) {
    state = resultSaved(state, 'run', uri);
    const next = followPage(position, state.resultsKey, resultPages(state.generatedMedia, state.pendingResults).length);
    expect(next).toBe(position);
    position = next;
  }
});

test('the page is pulled back only when the list shrinks under it', () => {
  // The user waits on the last placeholder, whose download then fails.
  let state = resultSaved(resultsFound(EMPTY, 'run', 2), 'run', 'file:///a.png');
  state = resultsSettled(state, 'run');
  const position = followPage({ resultsKey: 'run', index: 1 }, state.resultsKey, 1);
  expect(position).toEqual({ resultsKey: 'run', index: 0 });
});

test('a new run starts on its first page', () => {
  expect(followPage({ resultsKey: 'old', index: 3 }, 'run', 4)).toEqual({ resultsKey: 'run', index: 0 });
});

describe('movePage', () => {
  it('returns the same position when the page did not change, so effect-driven reports settle', () => {
    const position = { resultsKey: 'run-a', index: 1 };
    expect(movePage(position, 'run-a', 1)).toBe(position);
  });

  it('moves to a new page or run', () => {
    const position = { resultsKey: 'run-a', index: 1 };
    expect(movePage(position, 'run-a', 2)).toEqual({ resultsKey: 'run-a', index: 2 });
    expect(movePage(position, 'run-b', 1)).toEqual({ resultsKey: 'run-b', index: 1 });
  });
});

describe('the empty result area and the bar', () => {
  it('say the same verb for a phase, and nothing when idle', () => {
    expect(phaseVerb('queued')).toBe('Queued');
    expect(phaseVerb('generating')).toBe('Generating');
    expect(phaseVerb('downloading')).toBe('Saving');
    expect(phaseVerb('idle')).toBeUndefined();
  });

  it('give way to the pager as soon as output slots are known, before the first file lands', () => {
    expect(showsPager([], 0)).toBe(false);
    expect(showsPager([], 2)).toBe(true);
    expect(showsPager(['file:///a.png'], 0)).toBe(true);
  });
});

test('a pair with one output saved keeps both slots in place until the run settles', () => {
  let state: RunResults = { resultsKey: '', generatedMedia: [], pendingResults: 0 };
  state = resultsFound(state, 'run', 2);
  expect(resultPages(state.generatedMedia, state.pendingResults)).toEqual([{ kind: 'pending' }, { kind: 'pending' }]);
  expect(showsPager(state.generatedMedia, state.pendingResults)).toBe(true);

  state = resultSaved(state, 'run', 'file:///a.png');
  const partial = resultPages(state.generatedMedia, state.pendingResults);
  expect(partial).toEqual([{ kind: 'media', uri: 'file:///a.png' }, { kind: 'pending' }]);
  // On the second slot while the first is saved: the page stays put.
  const onSecond = movePage({ resultsKey: 'run', index: 0 }, 'run', 1);
  expect(followPage(onSecond, 'run', partial.length)).toBe(onSecond);

  // The second download failed: its slot goes, the saved one stays, the page comes back to it.
  state = resultsSettled(state, 'run');
  expect(resultPages(state.generatedMedia, state.pendingResults)).toEqual([{ kind: 'media', uri: 'file:///a.png' }]);
  expect(followPage(onSecond, 'run', 1)).toEqual({ resultsKey: 'run', index: 0 });
});
