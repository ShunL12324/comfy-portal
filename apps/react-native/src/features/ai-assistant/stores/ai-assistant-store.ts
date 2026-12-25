import AsyncStorage from '@react-native-async-storage/async-storage';
import { keyEntry, useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import type { SecretId } from '@/services/secrets/catalog';
import { bindProvider, providerKey, type EndpointKeys, type ProviderTarget } from '../provider-endpoint';
import { generateUUID } from '@/utils/uuid';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { AIProvider, requiresEndpoint } from '../types';

interface AIAssistantState {
  provider: AIProvider | null;
  customPrompt: string;
  endpointKeys: EndpointKeys;

  // Provider actions
  setProvider: (provider: Omit<AIProvider, 'id'>, keyId?: SecretId) => Promise<void>;
  updateProvider: (updates: Partial<Omit<AIProvider, 'id'>>) => void;
  clearProvider: (expected: AIProvider) => Promise<boolean>;
  setCustomPrompt: (prompt: string) => Promise<void>;

  // Getters
  isConfigured: () => boolean;
}

/** Whether the assistant can run, re-evaluated when the provider or its key changes. */
export function useAIConfigured(): boolean {
  const provider = useAIAssistantStore((state) => state.provider);
  const id = useAIAssistantStore((state) => provider && providerKey(provider, state));
  const keySet = useKeyIndexStore((state) => !!id && !!state.entries[id]);
  if (!provider?.modelName || !(keySet || provider.apiKey)) return false;
  return !requiresEndpoint(provider.type) || !!provider.endpointUrl;
}

/** Whether the key of the provider in use was refused: Settings' AI assistant row says so. */
export function useAIKeyRejected(): boolean {
  const provider = useAIAssistantStore((state) => state.provider);
  const id = useAIAssistantStore((state) => provider && providerKey(provider, state));
  return useKeyIndexStore((state) => !!id && state.entries[id]?.state === 'rejected');
}

export const useAIAssistantStore = create<AIAssistantState>()(
  persist(
    (set, get) => ({
      provider: null,
      customPrompt: '',
      endpointKeys: {},

      // Provider actions
      setProvider: async (provider, keyId) => {
        const current = get();
        const next = { ...provider, id: generateUUID() };
        try {
          await set({ provider: next, endpointKeys: bindProvider(provider, current, keyId) });
        } catch (error) {
          if (get().provider === next) {
            await set({ provider: current.provider, endpointKeys: current.endpointKeys });
          }
          throw error;
        }
      },

      updateProvider: (updates) => {
        const currentProvider = get().provider;
        if (!currentProvider) return;
        set({
          provider: {
            ...currentProvider,
            ...updates,
          },
        });
      },

      // Disconnecting leaves credentials in their original slots. Bind a legacy custom
      // endpoint before dropping the selection, or its saved key would become orphaned.
      clearProvider: async (expected) => {
        const current = get();
        if (current.provider !== expected || expected.apiKey) return false;
        const endpointKeys = bindProvider(expected, current);
        try {
          await set({ provider: null, endpointKeys });
          return true;
        } catch {
          if (!get().provider && get().endpointKeys === endpointKeys)
            await set({ provider: expected, endpointKeys: current.endpointKeys });
          return false;
        }
      },

      setCustomPrompt: async (prompt) => {
        const previous = get().customPrompt;
        if (previous === prompt) return;
        try {
          await set({ customPrompt: prompt });
        } catch (error) {
          if (get().customPrompt === prompt) await set({ customPrompt: previous });
          throw error;
        }
      },

      // Getters
      isConfigured: () => {
        const provider = get().provider;
        if (!provider?.modelName) return false;
        // The key is in the vault; a provider saved before it still carries its own until the migration runs.
        const id = providerKey(provider, get());
        if (!(id && keyEntry(id)) && !provider.apiKey) return false;
        // First-party providers supply their own base URL.
        return !requiresEndpoint(provider.type) || !!provider.endpointUrl;
      },
    }),
    {
      name: 'ai-assistant-storage',
      storage: createJSONStorage(() => AsyncStorage),
      // v1 introduced `type`. Everything saved before then was reached through
      // an OpenAI-compatible endpoint, so that's what those configs are.
      version: 1,
      migrate: (persisted: any) => {
        const provider = persisted?.provider;
        if (provider && !provider.type) {
          provider.type = 'openai-compatible';
          provider.name = provider.name || 'OpenAI-compatible';
        }
        return persisted;
      },
    },
  ),
);

/** Resolve at use time, including delayed model creation by a conversation for a previous endpoint. */
export function savedProviderKey(target: ProviderTarget) {
  return providerKey(target, useAIAssistantStore.getState());
}
