import { generateUUID } from '@/utils/uuid';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import type { Environment, EnvironmentModel, EnvironmentWorkflow } from '../types';
import { environmentContentSchema, storedEnvironmentContentSchema } from '../utils/environment-io';
import { guardedLibraryStorage, type LibraryPhase } from '@/features/workflow/stores/library-storage';
import { uniqueCopyName } from '@/features/workflow/utils/copy-name';

type EnvironmentContent = Omit<Environment, 'id' | 'exampleId' | 'createdAt' | 'updatedAt'>;

// A failed read is not an empty library. Keep the read state outside persist so a
// retry or error can never write initial data over the user's saved environments.
export const useEnvironmentRead = create<LibraryPhase>(() => 'reading');

export class EnvironmentWriteError extends Error {
  constructor(message = 'Couldn’t save the environment. Try again.') {
    super(message);
  }
}

export function retryEnvironmentRead() {
  if (useEnvironmentRead.getState() === 'failed') return useEnvironmentStore.persist.rehydrate();
}

function checkWritable() {
  if (useEnvironmentRead.getState() !== 'ready')
    throw new EnvironmentWriteError('Open Environments and retry loading your library.');
}

function checkEditable(environment: Environment | undefined) {
  checkWritable();
  if (!environment) throw new EnvironmentWriteError('This environment has been deleted.');
  if (environment.exampleId) throw new EnvironmentWriteError('Save a copy of this example before editing it.');
}

// A size read or a name edit should not reparse every workflow or invalidate untouched rows.
// Validate the changed fields with exactly the same rules as a new file.
function validatedChanges(current: Environment, updates: Partial<EnvironmentContent>) {
  const fields = environmentContentSchema.shape;
  return Object.fromEntries(
    (Object.keys(fields) as (keyof EnvironmentContent)[])
      .filter((key) => Object.prototype.hasOwnProperty.call(updates, key))
      .map((key) => {
        const parsed = fields[key].parse(updates[key]);
        if (key === 'models' || key === 'workflows') {
          // A reorder or insertion keeps unchanged records identifiable to any open detail sheet.
          const existing = new Set<EnvironmentModel | EnvironmentWorkflow>(current[key]);
          const incoming = updates[key] ?? [];
          return [
            key,
            (parsed as (EnvironmentModel | EnvironmentWorkflow)[]).map((item, i) =>
              existing.delete(incoming[i]) ? incoming[i] : item,
            ),
          ];
        }
        return [key, parsed];
      }),
  ) as Partial<EnvironmentContent>;
}

// The size cache is the only background change to an existing model. Track its
// replacement in memory so a late read keeps the current selection, never another
// row that happened to reuse the same URL. No identity is added to portable files.
const sizedModels = new WeakMap<EnvironmentModel, EnvironmentModel>();
export function currentModel(environment: Environment, original: EnvironmentModel) {
  const model = sizedModels.get(original) ?? original;
  return environment.models.includes(model) ? model : undefined;
}

/**
 * Reusable environment requirements.
 *
 * AsyncStorage rather than the keychain: these hold model URLs and workflow
 * JSON, which aren't secrets, and a workflow is far larger than the keychain's
 * practical per-item limit.
 */
interface EnvironmentState {
  environments: Environment[];
  /** Separate from a recipe. Never inherited by a copy, import or export. */
  favorites: string[];
  setFavorite: (original: Environment, favorite: boolean) => Promise<void>;
  /** Built-in example ids already added to the list, so a deleted example stays deleted. */
  seededExamples: string[];
  installExamples: (records: (Environment & { exampleId: string })[]) => Promise<void>;
  addEnvironment: (template: EnvironmentContent) => Promise<string>;
  updateEnvironment: (id: string, updates: Partial<EnvironmentContent>) => Promise<void>;
  removeEnvironment: (id: string) => Promise<void>;
  removeResource: (
    id: string,
    item: string | EnvironmentModel | EnvironmentWorkflow,
    extensionIndex?: number,
  ) => Promise<false | (() => Promise<boolean>)>;
  cacheModelSize: (id: string, original: EnvironmentModel, sizeBytes: number) => void;
  duplicateEnvironment: (
    id: string,
    edits?: Partial<Pick<Environment, 'name' | 'description'>>,
  ) => Promise<string | null>;
  getEnvironment: (id: string) => Environment | undefined;
}

export const useEnvironmentStore = create<EnvironmentState>()(
  persist(
    (set, get) => {
      // A write publishes optimistically in Zustand. Serialize edits to this file,
      // and never report success until this particular set() has reached storage.
      let writing = false;
      // A metadata lookup can finish during any edit. Wait before publishing
      // its size and look up the original row again, including after a rollback.
      let caching: Promise<unknown> | undefined;
      const sizes = new Map<EnvironmentModel, { id: string; bytes: number }>();
      function applySizes() {
        if (writing || caching || !sizes.size) return;
        const pending = new Map(sizes);
        sizes.clear();
        let changed = false;
        const environments = get().environments.map((environment) => {
          if (environment.exampleId || !environment.models.some((model) => pending.get(model)?.id === environment.id))
            return environment;
          const models = environment.models.map((original) => {
            const result = pending.get(original);
            if (!result || result.id !== environment.id || original.sizeBytes !== undefined) return original;
            const sized = { ...original, sizeBytes: result.bytes };
            sizedModels.set(original, sized);
            changed = true;
            return sized;
          });
          return { ...environment, models };
        });
        if (!changed || useEnvironmentRead.getState() !== 'ready') return;
        // The size cache is optional. Serialize it with edits but keep a read
        // result visible if its cache write fails.
        caching = Promise.resolve(set({ environments }))
          .catch(() => {})
          .finally(() => {
            caching = undefined;
            applySizes();
          });
      }
      async function write(
        environments: Environment[],
        seededExamples = get().seededExamples,
        favorites = get().favorites,
      ) {
        if (writing) throw new EnvironmentWriteError('Another change is still saving. Try again.');
        const before = get();
        writing = true;
        try {
          if (caching) await caching;
          await set({ environments, seededExamples, favorites });
        } catch {
          if (get().environments === environments && get().favorites === favorites) {
            // Restore memory even on a full disk. In case the backend wrote and
            // then rejected, also try to put the previous snapshot back on disk.
            try {
              await set({
                environments: before.environments,
                seededExamples: before.seededExamples,
                favorites: before.favorites,
              });
            } catch {
              /* surfaced below */
            }
          }
          throw new EnvironmentWriteError();
        } finally {
          writing = false;
          applySizes();
        }
      }
      return {
        environments: [],
        favorites: [],
        setFavorite: async (original, favorite) => {
          checkWritable();
          const { environments, seededExamples, favorites } = get();
          if (!environments.includes(original))
            throw new EnvironmentWriteError('The environment changed. Open it again.');
          if (favorites.includes(original.id) === favorite) return;
          await write(
            environments,
            seededExamples,
            favorite ? [...favorites, original.id] : favorites.filter((id) => id !== original.id),
          );
        },
        seededExamples: [],

        installExamples: async (records) => {
          checkWritable();
          await write(
            [...get().environments, ...records],
            [...get().seededExamples, ...records.map(({ exampleId }) => exampleId)],
          );
        },

        addEnvironment: async (template) => {
          checkWritable();
          const now = new Date().toISOString();
          const created: Environment = {
            ...environmentContentSchema.parse(template),
            id: generateUUID(),
            createdAt: now,
            updatedAt: now,
          };
          await write([...get().environments, created]);
          return created.id;
        },

        updateEnvironment: async (id, updates) => {
          checkEditable(get().getEnvironment(id));
          await write(
            get().environments.map((t) =>
              t.id === id ? { ...t, ...validatedChanges(t, updates), updatedAt: new Date().toISOString() } : t,
            ),
          );
        },

        removeEnvironment: async (id) => {
          checkEditable(get().getEnvironment(id));
          await write(
            get().environments.filter((t) => t.id !== id),
            get().seededExamples,
            get().favorites.filter((value) => value !== id),
          );
        },

        // Operate on the original local entries. Removing one old link must remain possible
        // even if other entries still need repair before this environment can be shared.
        removeResource: async (id, item, extensionIndex) => {
          const current = get().getEnvironment(id);
          if (!current || current.exampleId || useEnvironmentRead.getState() !== 'ready') return false;
          const kind = typeof item === 'string' ? 'extensions' : 'url' in item ? 'models' : 'workflows';
          const entries: (string | EnvironmentModel | EnvironmentWorkflow)[] = current[kind];
          const index =
            typeof item === 'string' && extensionIndex !== undefined ? extensionIndex : entries.indexOf(item);
          if (index < 0 || entries[index] !== item) return false;
          if (typeof item === 'string' && extensionIndex === undefined && index !== entries.lastIndexOf(item))
            return false;
          const kept = entries.filter((_, i) => i !== index);
          await write(
            get().environments.map((entry) =>
              entry === current ? { ...entry, [kind]: kept, updatedAt: new Date().toISOString() } : entry,
            ),
          );
          // Only restore the exact list this action produced. A later edit to a
          // different section (or a rename) remains intact. A second Undo is inert.
          return async () => {
            const latest = get().getEnvironment(id);
            if (!latest || latest[kind] !== kept || useEnvironmentRead.getState() !== 'ready') return false;
            await write(
              get().environments.map((entry) =>
                entry === latest ? { ...entry, [kind]: entries, updatedAt: new Date().toISOString() } : entry,
              ),
            );
            return true;
          };
        },

        cacheModelSize: (id, original, sizeBytes) => {
          if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || original.sizeBytes !== undefined) return;
          if (useEnvironmentRead.getState() !== 'ready') return;
          sizes.set(original, { id, bytes: sizeBytes });
          applySizes();
        },

        duplicateEnvironment: async (id, edits) => {
          const source = get().environments.find((t) => t.id === id);
          if (!source) return null;
          return get().addEnvironment({
            ...source,
            ...edits,
            name: uniqueCopyName(
              edits?.name?.trim() || source.name,
              get().environments.map((item) => item.name),
            ),
          });
        },

        getEnvironment: (id) => get().environments.find((t) => t.id === id),
      };
    },
    {
      name: 'cp-environments-v2',
      ...guardedLibraryStorage<EnvironmentState, EnvironmentState>(
        useEnvironmentRead.getState,
        useEnvironmentRead.setState,
      ),
      merge: (stored, initial) => {
        if (stored === undefined) return initial;
        const { environments, seededExamples = [], favorites = [] } = stored as EnvironmentState;
        if (
          !Array.isArray(environments) ||
          new Set(environments.map((entry) => entry?.id)).size !== environments.length ||
          !Array.isArray(favorites) ||
          !favorites.every((id) => typeof id === 'string') ||
          !Array.isArray(seededExamples) ||
          !seededExamples.every((id) => typeof id === 'string') ||
          !environments.every(
            (entry) =>
              entry &&
              typeof entry.id === 'string' &&
              !!entry.id &&
              Array.isArray(entry.models) &&
              Array.isArray(entry.extensions) &&
              Array.isArray(entry.workflows) &&
              typeof entry.description === 'string' &&
              storedEnvironmentContentSchema.safeParse(entry).success,
          )
        )
          throw new Error('Could not read saved environments.');
        // Old rows have no source identifier. A matching name, graph or URL is
        // insufficient evidence that the user did not import it themselves.
        const verified = environments.map((entry) => {
          if (
            entry.exampleId === undefined ||
            (typeof entry.exampleId === 'string' && seededExamples.includes(entry.exampleId))
          )
            return entry;
          const { exampleId: _unknown, ...saved } = entry;
          return saved;
        });
        const ids = new Set(verified.map((item) => item.id));
        return {
          ...initial,
          environments: verified,
          seededExamples,
          favorites: [...new Set(favorites)].filter((id) => ids.has(id)),
        };
      },
    },
  ),
);

export function useEnvironmentsHydrated() {
  return useEnvironmentRead() === 'ready';
}
