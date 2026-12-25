import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import type { PersistStorage, StorageValue } from 'zustand/middleware';

type Library = 'connections' | 'workflows' | 'preferences';
export type LibraryPhase = 'reading' | 'ready' | 'failed';

export const useLibraryRead = create<Record<Library, LibraryPhase>>(() => ({
  connections: 'reading',
  workflows: 'reading',
  preferences: 'reading',
}));

/**
 * A rejected read never calls persist.onFinishHydration. Observe the error callback too.
 * Writes from observers during a failed read must not replace an existing library with
 * the in-memory defaults. Keep Zustand's JSON envelope and its normal write promise.
 */
export function guardedLibraryStorage<T, S>(
  readPhase: () => LibraryPhase,
  setPhase: (value: LibraryPhase) => void,
  optional = false,
) {
  const storage: PersistStorage<S> = {
    async getItem(name) {
      const raw = await AsyncStorage.getItem(name);
      if (raw == null) return null;
      try {
        const value: StorageValue<S> = JSON.parse(raw);
        if (!value?.state || typeof value.state !== 'object' || (value.version ?? 0) !== 0)
          throw new Error('Unrecognized library format');
        return value;
      } catch (reason) {
        // Losing optional UI choices should never prevent access to a healthy library.
        // A disk error above still takes the retry path, preserving the original file.
        if (optional) return null;
        throw reason;
      }
    },
    setItem(name, value) {
      if (readPhase() === 'ready') return AsyncStorage.setItem(name, JSON.stringify(value));
    },
    removeItem: (name) => AsyncStorage.removeItem(name),
  };
  return {
    storage,
    onRehydrateStorage() {
      setPhase('reading');
      return (state?: T) => setPhase(state ? 'ready' : 'failed');
    },
  };
}

export function libraryStorage<T, S>(library: Library) {
  return guardedLibraryStorage<T, S>(
    () => useLibraryRead.getState()[library],
    (phase) => useLibraryRead.setState({ [library]: phase }),
    library === 'preferences',
  );
}
