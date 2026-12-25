import type { EnvironmentModel } from '../types';
import { environmentModelFile } from './workflow-models';

export class ModelConflictError extends Error {}

/** The same file in the same folder is an update, including a change of download source.
 * A matching link also identifies an existing entry when a user corrects its folder. */
export function putModel(models: EnvironmentModel[], entry: EnvironmentModel) {
  const filename = environmentModelFile(entry);
  let position = -1;
  for (const [index, item] of models.entries()) {
    const sameTarget = item.type === entry.type && filename && environmentModelFile(item) === filename;
    if (!sameTarget && item.url !== entry.url) continue;
    if (position !== -1)
      throw new ModelConflictError(
        `The link and ${entry.type}/${filename} match multiple entries. Remove the unwanted entry first. No models changed.`,
      );
    position = index;
  }
  if (position < 0) return { models: [...models, entry], replaced: false };
  return {
    models: models.map((item, index) => (index === position ? entry : item)),
    replaced: true,
    previous: models[position],
  };
}

export const normalizeRepo = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\.git$/i, '');

export function addExtension(extensions: string[], input: string) {
  const url = normalizeRepo(input);
  const exists = extensions.some((existing) => normalizeRepo(existing).toLowerCase() === url.toLowerCase());
  return { extensions: exists ? extensions : [...extensions, url], added: !exists, url };
}
