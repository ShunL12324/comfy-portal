import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import type { PersistStorage } from 'zustand/middleware';

type Part = 'currentId' | 'sessions' | 'inbox';
type Phase = 'reading' | 'ready' | 'failed';
export const useChatRead = create<Record<Part, Phase>>(() => ({
  currentId: 'reading',
  sessions: 'reading',
  inbox: 'reading',
}));

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A failed read never calls onFinishHydration. Keep the old file and prevent default
 * values from being written over it, even by a change outside the assistant screen.
 * Hydrate only the persisted field. The inbox also owns transient in-flight state. */
export function chatStorage<T, K extends keyof T & Part>(
  key: K,
  decode: (value: unknown, from: number) => T[K],
  version = 0,
) {
  const storage: PersistStorage<Pick<T, K>> = {
    async getItem(name) {
      const raw = await AsyncStorage.getItem(name);
      if (raw === null) return null;
      const envelope: unknown = JSON.parse(raw);
      if (!record(envelope) || !record(envelope.state)) throw new Error('Invalid conversation data');
      const from = envelope.version ?? 0;
      if (from !== 0 && from !== version) throw new Error('Unknown conversation format');
      const state = { [key]: decode(envelope.state[key], from) } as Pick<T, K>;
      // Write a migration exactly once, only after validating all records. A failed write
      // also leaves this store blocked until the user explicitly retries the read.
      if (from !== version) await AsyncStorage.setItem(name, JSON.stringify({ state, version }));
      return { state, version };
    },
    setItem(name, value) {
      if (useChatRead.getState()[key] === 'ready') return AsyncStorage.setItem(name, JSON.stringify(value));
    },
    removeItem: (name) => AsyncStorage.removeItem(name),
  };
  return {
    storage,
    version,
    onRehydrateStorage() {
      useChatRead.setState({ [key]: 'reading' });
      return (state?: T) => useChatRead.setState({ [key]: state ? 'ready' : 'failed' });
    },
  };
}
