import { formatCount } from '@/utils/format';
import { hasLinkCredentials } from '@/utils/portable-link';
import type { Environment, EnvironmentModel, EnvironmentWorkflow } from '../types';
import { modelHostName, modelKindLabel, modelTitle } from './environment-resources';
import { environmentModelFile, extensionRepo } from './workflow-models';

export type EnvironmentResource = 'models' | 'extensions' | 'workflows';

export interface ResourceRow {
  key: string;
  name: string;
  detail: string;
  searchable: string;
  model?: EnvironmentModel;
  workflow?: EnvironmentWorkflow;
  extension?: string;
  extensionIndex?: (current: readonly string[]) => number;
}

function searchableLink(url?: string) {
  return url && !hasLinkCredentials(url) ? url : '';
}

export function resourceRows(
  environment: Pick<Environment, 'models' | 'extensions' | 'workflows'>,
  resource: EnvironmentResource,
): ResourceRow[] {
  // The list needs unique, non-sensitive React keys even for older files with duplicate
  // names and links. Selection and removal use the original entry, never this display key.
  const occurrences = new Map<string, number>();
  const rowKey = (label: string) => {
    const count = (occurrences.get(label) ?? 0) + 1;
    occurrences.set(label, count);
    return count + ':' + label;
  };
  if (resource === 'models')
    return environment.models.map((model) => {
      const name = modelTitle(model).title;
      const detail = modelKindLabel(model.type);
      return {
        key: rowKey(model.type + '/' + environmentModelFile(model)),
        name,
        detail,
        model,
        searchable: [
          name,
          model.label,
          environmentModelFile(model),
          searchableLink(model.url),
          searchableLink(model.pageUrl),
          modelHostName(model),
          detail,
          model.type,
        ]
          .join(' ')
          .toLowerCase(),
      };
    });
  if (resource === 'extensions')
    return environment.extensions.map((url, index) => {
      const { name, owner } = extensionRepo(url);
      const detail = `github.com/${owner}/${name}`;
      return {
        key: rowKey(detail),
        name,
        detail,
        extension: url,
        // Extensions are plain strings, so identical legacy entries have no
        // independent identity once their list is replaced.
        extensionIndex: (current: readonly string[]) => {
          const original = environment.extensions;
          if (current === original) return index;
          if (original.indexOf(url) !== original.lastIndexOf(url)) return -1;
          const match = current.indexOf(url);
          return match === current.lastIndexOf(url) ? match : -1;
        },
        searchable: (searchableLink(url) || detail).toLowerCase(),
      };
    });
  return environment.workflows.map((workflow) => {
    const { name, data } = workflow;
    const detail = formatCount(Object.keys(data).length, 'node');
    return { key: rowKey(name), name, detail, workflow, searchable: `${name} ${detail}`.toLowerCase() };
  });
}

export function filterResources(rows: ResourceRow[], query: string, filter: string) {
  const needle = query.trim().toLowerCase();
  return rows.filter(
    ({ model, searchable }) => (filter === 'all' || filter === model?.type) && searchable.includes(needle),
  );
}

export function modelFilters(models: EnvironmentModel[]) {
  return [
    { value: 'all', label: 'All' },
    ...Array.from(new Set(models.map(({ type }) => type)), (value) => ({ value, label: modelKindLabel(value) })),
  ];
}

/** Keep otherwise identical legacy entries distinguishable even after a search narrows the group. */
export function resourceLabels(rows: ResourceRow[]) {
  const counts = new Map<string, number>();
  const labels = new Map<string, number>();
  for (const { name } of rows) counts.set(name, (counts.get(name) ?? 0) + 1);
  return rows.map((row) => {
    const label = counts.get(row.name) === 1 ? row.name : row.name + ' (' + row.detail + ')';
    const occurrence = (labels.get(label) ?? 0) + 1;
    labels.set(label, occurrence);
    return { row, label: occurrence === 1 ? label : label + ' #' + occurrence };
  });
}

/** Only a filename or workflow name travels through the router. When it is ambiguous,
 * show all matching rows so the user can choose which entry to open. */
export function resourceStart(
  rows: ResourceRow[],
  resource: EnvironmentResource,
  params: { open?: string; add?: string; file?: string },
) {
  const file = resource === 'models' ? params.file : undefined;
  const name = resource === 'workflows' ? params.open : undefined;
  if (!file && !name) return { query: '', selected: null, add: params.add === '1' ? '' : null };
  const matches = rows.filter((row) =>
    file ? row.model && environmentModelFile(row.model) === file : row.name === name,
  );
  if (matches.length === 1) return { query: '', selected: matches[0], add: null };
  if (!matches.length && file) return { query: '', selected: null, add: file };
  return { query: file || name || '', selected: null, add: null };
}
