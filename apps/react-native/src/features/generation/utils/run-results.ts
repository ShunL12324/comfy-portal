/**
 * The Run page's result list while a run's outputs arrive one by one.
 *
 * One run owns the list at a time, identified by `resultsKey`. A run takes it
 * over when its outputs are found, so the pages fill in place: `pendingResults`
 * placeholder pages follow the saved media and turn into media as saves land.
 * Updates from a run that no longer owns the list are dropped; its outputs are
 * still in the gallery.
 */
export interface SavedResults {
  /** The run whose outputs are listed; changes only when another run takes over. */
  resultsKey: string;
  /** Saved outputs, in history order. */
  generatedMedia: string[];
  /** IDs retained with the selected history slots, even if another job reuses their URLs. */
  assetIds?: (string | undefined)[];
}

export interface RunResults extends SavedResults {
  /** Outputs still downloading, shown as placeholder pages after the media. */
  pendingResults: number;
}

export function filterSavedResults(
  before: SavedResults,
  keep: (uri: string, assetId: string | undefined, index: number) => boolean,
): SavedResults {
  const ids: SavedResults['assetIds'] = [];
  const generatedMedia = before.generatedMedia.filter((uri, index) => {
    const assetId = before.assetIds?.[index];
    if (!keep(uri, assetId, index)) return false;
    ids.push(assetId);
    return true;
  });
  if (generatedMedia.length === before.generatedMedia.length) return before;
  return { resultsKey: before.resultsKey, generatedMedia, assetIds: before.assetIds ? ids : undefined };
}

/**
 * History may still show a snapshot taken before the latest save. Reopening
 * the same job adds its IDs without rewinding the live list or its pending slots.
 */
export function openSavedRun(state: RunResults, selection: SavedResults): RunResults {
  if (selection.resultsKey !== state.resultsKey) return { ...selection, pendingResults: 0 };
  const generatedMedia = [...selection.generatedMedia];
  const assetIds = generatedMedia.map((_, i) => selection.assetIds?.[i]);
  const selectedIds = new Set(assetIds.filter(Boolean));
  const paths = new Set(generatedMedia);
  state.generatedMedia.forEach((uri, index) => {
    const id = state.assetIds?.[index];
    if (id ? selectedIds.has(id) : paths.has(uri)) return;
    generatedMedia.push(uri);
    assetIds.push(id);
  });
  return { ...selection, generatedMedia, assetIds, pendingResults: state.pendingResults };
}

/** A finalize pass for `runKey` is about to download `count` outputs. */
export function resultsFound(state: RunResults, runKey: string, count: number): RunResults {
  if (state.resultsKey === runKey) return { ...state, pendingResults: count };
  // An empty pass (everything was already saved) keeps the previous results up.
  if (count <= 0) return state;
  return { resultsKey: runKey, generatedMedia: [], pendingResults: count };
}

/** One of `runKey`'s outputs was saved. */
export function resultSaved(state: RunResults, runKey: string, uri: string): RunResults {
  if (state.resultsKey !== runKey) return state;
  // An open History group has already received the committed file from the index.
  // The live callback accounts for its pending page without appending a second copy.
  if (state.assetIds?.some((id, index) => id && state.generatedMedia[index] === uri)) {
    return state.pendingResults ? { ...state, pendingResults: state.pendingResults - 1 } : state;
  }
  return {
    ...state,
    generatedMedia: [...state.generatedMedia, uri],
    ...(state.assetIds ? { assetIds: [...state.assetIds, undefined] } : {}),
    pendingResults: Math.max(0, state.pendingResults - 1),
  };
}

/** `runKey` is done saving: placeholders left over from failed downloads go. */
export function resultsSettled(state: RunResults, runKey: string): RunResults {
  if (state.resultsKey !== runKey || state.pendingResults === 0) return state;
  return { ...state, pendingResults: 0 };
}

export type ResultPage = { kind: 'media'; uri: string } | { kind: 'pending' };

/** Saved media, then one placeholder page per output still downloading. */
export function resultPages(media: string[], pending: number): ResultPage[] {
  return [
    ...media.map((uri): ResultPage => ({ kind: 'media', uri })),
    ...Array.from({ length: Math.max(0, pending) }, (): ResultPage => ({ kind: 'pending' })),
  ];
}

export interface PagerPosition {
  resultsKey: string;
  index: number;
}

/**
 * Where the pager stands after the result list changed. A new run starts at
 * the first page; within a run the user's page is kept, and only pulled back
 * when the list shrank under it (a failed download's placeholder removed, or a
 * result deleted).
 */
export function followPage(position: PagerPosition, resultsKey: string, pageCount: number): PagerPosition {
  if (position.resultsKey !== resultsKey) return { resultsKey, index: 0 };
  const index = Math.max(0, Math.min(position.index, pageCount - 1));
  return index === position.index ? position : { resultsKey, index };
}

/**
 * The pager moved to `index`. Returns the same object when nothing changed, so
 * a caller that reports its current page on every render (the media viewer's
 * index effect) settles instead of looping.
 */
export function movePage(position: PagerPosition, resultsKey: string, index: number): PagerPosition {
  return position.resultsKey === resultsKey && position.index === index ? position : { resultsKey, index };
}

export type RunPhase = 'idle' | 'queued' | 'generating' | 'downloading';

/**
 * The one verb for a run's phase, shared by the bar's progress block and the empty result area so they never
 * disagree. Idle has none.
 */
export const PHASE_VERB = { queued: 'Queued', generating: 'Generating', downloading: 'Saving' } as const;

export function phaseVerb(phase: RunPhase): string | undefined {
  return phase === 'idle' ? undefined : PHASE_VERB[phase];
}

/**
 * What the result area shows: the pager as soon as a run's output slots are known (saved or still saving, so
 * no slot moves when the first file lands), else the placeholder.
 */
export function showsPager(media: string[], pending: number): boolean {
  return media.length + Math.max(0, pending) > 0;
}
