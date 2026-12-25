import { useCallback, useEffect, useState } from 'react';
import { isHuggingFaceUrl, sizeFailure } from '@/services/model-url';
import { useKeyEntry } from '@/features/keys/stores/key-index-store';
import { readHuggingFaceSize } from '../services/model-access';
import { useEnvironmentStore } from '../stores/environment-store';
import type { EnvironmentModel } from '../types';
import { modelSizeState, type SizeFailure } from '../utils/environment-resources';

// A failed read is remembered for the session, so reopening the sheet doesn't ask again; Retry does.
const failures = new Map<string, { tokenDate?: number; failure: SizeFailure }>();

/**
 * A model's size for its details sheet. Hugging Face file links report none, so an older model without one
 * is read once, the first time its sheet opens, and cached on the record.
 */
export function useModelSize(environmentId: string, model: EnvironmentModel | undefined) {
  // A token added or replaced (in place, from the failure's notice) reads the size again.
  const token = useKeyEntry('hf')?.addedAt;
  const url = model?.url;
  const readable = !!url && model?.sizeBytes === undefined && isHuggingFaceUrl(url);
  const [revision, setRevision] = useState(0);
  // Bumped when a read fails, so the failure (kept in the session map) shows.
  const [, setFailed] = useState(0);
  const previous = url ? failures.get(url) : undefined;
  const failure = previous && previous.tokenDate === token ? previous.failure : undefined;

  useEffect(() => {
    if (!readable || !model || !url || failure) return;
    let active = true;
    readHuggingFaceSize(url)
      .then((bytes) => useEnvironmentStore.getState().cacheModelSize(environmentId, model, bytes))
      .catch((error) => {
        if (!active) return;
        failures.set(url, { tokenDate: token, failure: sizeFailure(error) });
        setFailed((value) => value + 1);
      });
    return () => {
      active = false;
    };
  }, [environmentId, model, readable, url, token, revision, failure]);

  const retry = useCallback(() => {
    if (url) failures.delete(url);
    setRevision((value) => value + 1);
  }, [url]);

  return { size: modelSizeState({ sizeBytes: model?.sizeBytes, readable, failure }), retry };
}
