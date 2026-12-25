import AsyncStorage from '@react-native-async-storage/async-storage';

import catalog from './model-catalog.json';
import { AIProviderType } from './types';
import { endpointBase } from './provider-endpoint';
import { savedProviderKey } from './stores/ai-assistant-store';
import { peekSecret } from '@/services/secrets/vault';

/**
 * Known models per provider, used to turn the model field into a picker.
 *
 * The AI SDK ships no model lists, so this comes from models.dev. A trimmed
 * copy is bundled (see tools/update-model-catalog.mjs) so the picker works
 * offline and before a key is entered; `refreshCatalog` pulls a current copy on
 * demand for models released since the build.
 *
 * Entries are only ever suggestions — the field stays free text, so a model
 * missing here is never a dead end.
 */

export interface CatalogModel {
  id: string;
  name: string;
  reasoning?: boolean;
  context?: number;
}

type RawModels = Record<string, { name: string; reasoning?: boolean; context?: number }>;
type RawProviders = Partial<Record<AIProviderType, RawModels>>;

const SOURCE_URL = 'https://models.dev/api.json';
const CACHE_KEY = 'model-catalog-cache';

/** models.dev provider ids that differ from our provider type. */
const SOURCE_IDS: Partial<Record<AIProviderType, string>> = {
  fireworks: 'fireworks-ai',
};

const bundled = catalog.providers as RawProviders;

/** Refreshed copy for this session, if the user pulled one. */
let live: RawProviders | null = null;

function toList(models: RawModels | undefined): CatalogModel[] {
  if (!models) return [];
  return Object.entries(models)
    .map(([id, model]) => ({ id, ...model }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Models listed by an OpenAI-compatible endpoint, per base URL, once fetched. */
const endpointModels = new Map<string, CatalogModel[]>();
const ENDPOINT_CACHE_KEY = 'model-catalog-endpoints';

/**
 * Known tool-capable models for a provider, best available copy. An
 * OpenAI-compatible provider has no entry on models.dev; its list is the one
 * its own endpoint returned.
 */
export function getCatalogModels(type: AIProviderType, endpointUrl?: string): CatalogModel[] {
  if (type === 'openai-compatible') return endpointModels.get(endpointBase(endpointUrl) ?? '') ?? [];
  return toList(live?.[type] ?? bundled[type]);
}

/** The model's context window in tokens, when the catalogue knows it. */
export function contextWindowOf(provider: { type: AIProviderType; endpointUrl?: string; modelName: string }) {
  return getCatalogModels(provider.type, provider.endpointUrl).find((model) => model.id === provider.modelName)
    ?.context;
}

/**
 * Ask an OpenAI-compatible endpoint which models it serves (`GET /models`,
 * the OpenAI list format OpenRouter, nano-gpt, Ollama and the rest follow).
 * Where the endpoint says which models take tools (OpenRouter's
 * `supported_parameters`), the rest are left out, as in the bundled lists.
 */
export async function refreshEndpointModels(
  endpointUrl: string,
  draft?: { endpointUrl: string; key: string },
): Promise<CatalogModel[]> {
  const base = endpointBase(endpointUrl);
  if (!base) throw new Error('Enter an HTTP or HTTPS endpoint URL without credentials, a query or a fragment.');
  if (draft && endpointBase(draft.endpointUrl) !== base)
    throw new Error('The endpoint changed. Add a key for this address.');
  // The stored lists for other endpoints are written back below: read them first so none is dropped.
  await loadCachedCatalog();
  // The endpoint's own key, from the vault; a public endpoint lists its models without one.
  const keyId = savedProviderKey({ type: 'openai-compatible', endpointUrl: base });
  const apiKey = draft?.key ?? (keyId && peekSecret(keyId));
  const response = await fetch(`${base}/models`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
  });
  if (!response.ok) throw new Error(`The endpoint returned HTTP ${response.status} for /models`);
  const body = await response.json();
  const rows: any[] = Array.isArray(body?.data) ? body.data : Array.isArray(body) ? body : [];
  const models = rows
    .filter((row) => typeof row?.id === 'string')
    .filter((row) => !Array.isArray(row.supported_parameters) || row.supported_parameters.includes('tools'))
    .map((row) => ({
      id: row.id as string,
      name: typeof row.name === 'string' && row.name ? row.name : (row.id as string),
      ...(row.context_length ? { context: Number(row.context_length) } : {}),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  endpointModels.set(base, models);
  await AsyncStorage.setItem(ENDPOINT_CACHE_KEY, JSON.stringify(Object.fromEntries(endpointModels))).catch(() => {});
  return models;
}

/**
 * Fetch a current catalogue from models.dev.
 *
 * Downloads the full ~4 MB payload and filters locally — models.dev has no
 * per-provider endpoint — so this is user-initiated, never automatic.
 */
export async function refreshCatalog(): Promise<number> {
  const response = await fetch(SOURCE_URL);
  if (!response.ok) throw new Error(`models.dev returned HTTP ${response.status}`);
  const data = await response.json();

  const providers: RawProviders = {};
  let count = 0;

  for (const type of Object.keys(bundled) as AIProviderType[]) {
    const source = data[SOURCE_IDS[type] ?? type];
    if (!source?.models) continue;

    const models: RawModels = {};
    for (const [id, model] of Object.entries(source.models as Record<string, any>)) {
      // A model that can't call tools can't drive the workflow.
      if (!model.tool_call) continue;
      models[id] = {
        name: model.name ?? id,
        ...(model.reasoning ? { reasoning: true } : {}),
        ...(model.limit?.context ? { context: model.limit.context } : {}),
      };
      count++;
    }
    providers[type] = models;
  }

  live = providers;
  await AsyncStorage.setItem(CACHE_KEY, JSON.stringify(providers)).catch(() => {});
  return count;
}

let cacheLoad: Promise<void> | null = null;

/**
 * Load the last refreshed catalogue and endpoint lists from storage, once.
 * Called at startup; later callers get the same promise, so a screen can await
 * it before reading. A refresh that lands first wins over the older cache.
 */
export function loadCachedCatalog(): Promise<void> {
  cacheLoad ??= (async () => {
    try {
      const raw = await AsyncStorage.getItem(CACHE_KEY);
      if (raw && !live) live = JSON.parse(raw);
      const endpoints = await AsyncStorage.getItem(ENDPOINT_CACHE_KEY);
      if (endpoints) {
        for (const [url, models] of Object.entries(JSON.parse(endpoints) as Record<string, CatalogModel[]>)) {
          const base = endpointBase(url);
          if (base && !endpointModels.has(base)) endpointModels.set(base, models);
        }
      }
    } catch {
      // A bad cache just means we fall back to the bundled copy.
    }
  })();
  return cacheLoad;
}
