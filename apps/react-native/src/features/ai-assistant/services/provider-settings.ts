import { refreshEndpointModels, type CatalogModel } from '@/features/ai-assistant/model-catalog';
import { endpointBase, endpointIdentity, type ProviderTarget } from '@/features/ai-assistant/provider-endpoint';
import { savedProviderKey, useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { requiresEndpoint, type AIProvider } from '@/features/ai-assistant/types';
import { checkKey, removeKey, storeKey, type CheckResult } from '@/features/keys/services/keys';
import { keyEntry, useKeyIndexStore, type KeyEntry } from '@/features/keys/stores/key-index-store';
import { aiSecretId, lastFour, type SecretId } from '@/services/secrets/catalog';
import { generateUUID } from '@/utils/uuid';

type ProviderDraft = Omit<AIProvider, 'id' | 'apiKey'>;

/** The actual draft is held by these closures, never a prop, transcript, persistent store or error message. */
export interface PendingKey {
  entry: KeyEntry;
  matches: (target: ProviderTarget) => boolean;
  test: (modelName: string) => Promise<CheckResult>;
  list: () => Promise<CatalogModel[]>;
  commit: () => Promise<SecretId>;
}

export async function stageProviderKey(
  provider: ProviderDraft,
  value: string,
  force = false,
): Promise<{ result: CheckResult; pending?: PendingKey }> {
  const { type, modelName } = provider;
  const endpointUrl = endpointBase(provider.endpointUrl);
  const identity = endpointIdentity(provider);
  if (!identity || !endpointUrl || !value.trim()) throw new Error('Enter the endpoint URL and key first.');
  const draft = value.trim();
  // Never overwrite a working item: a keychain write can succeed and its read-back can still fail.
  const id = aiSecretId(type + '.' + generateUUID());
  const test = (model: string) => checkKey(id, draft, { ai: { endpointUrl, modelName: model } });
  let result = await test(modelName);
  if (result.state === 'rejected' && !force) return { result };
  const entry: KeyEntry = { ...result, id, kind: 'ai', addedAt: Date.now(), lastFour: lastFour(draft) };
  return {
    result,
    pending: {
      entry,
      matches: (target) => endpointIdentity(target) === identity,
      test: async (model) => {
        result = await test(model);
        return result;
      },
      list: () => {
        if (type !== 'openai-compatible') throw new Error('Only compatible endpoints have a model list.');
        return refreshEndpointModels(endpointUrl, { endpointUrl, key: draft });
      },
      commit: async () => {
        try {
          await storeKey(id, draft);
        } catch (error) {
          // Only this draft owns this slot. The active credential is untouched even if cleanup fails.
          await removeKey(id).catch(() => {});
          throw error;
        }
        useKeyIndexStore.getState().record(id, result);
        return id;
      },
    },
  };
}

/** A verified keychain write precedes the single store update that switches requests to the new endpoint. */
export async function saveProviderDraft(provider: ProviderDraft, pending?: PendingKey) {
  const endpointUrl = requiresEndpoint(provider.type) ? endpointBase(provider.endpointUrl) : undefined;
  const modelName = provider.modelName.trim();
  if (!modelName || (requiresEndpoint(provider.type) && !endpointUrl))
    throw new Error('Complete the provider settings.');
  if (pending && !pending.matches(provider)) throw new Error('Add a key for this endpoint.');
  const previous = savedProviderKey(provider);
  const id = pending ? await pending.commit() : previous;
  if (!id || !keyEntry(id)) throw new Error('Add a key for this provider.');
  const { type, name, temperature } = provider;
  try {
    await useAIAssistantStore.getState().setProvider({ type, name, temperature, endpointUrl, modelName }, id);
  } catch (error) {
    if (pending && id !== previous) await removeKey(id).catch(() => {});
    throw error;
  }
  // Retire only a replacement at this exact endpoint, after the new binding has been persisted.
  if (
    pending &&
    previous &&
    previous !== id &&
    !Object.values(useAIAssistantStore.getState().endpointKeys).includes(previous)
  ) {
    await removeKey(previous).catch(() => {});
  }
}

export function changedProvider(provider: ProviderDraft, saved: AIProvider | null) {
  return (
    provider.type !== (saved?.type ?? 'openai') ||
    provider.modelName.trim() !== (saved?.modelName ?? '') ||
    (requiresEndpoint(provider.type) && provider.endpointUrl?.trim() !== saved?.endpointUrl?.trim()) ||
    provider.temperature !== (saved?.temperature ?? 0.7)
  );
}
