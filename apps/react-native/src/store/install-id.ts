import AsyncStorage from '@react-native-async-storage/async-storage';
import { generateUUID } from '@/utils/uuid';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface InstallIdState {
  /** Stable across launches. Each socket appends a fresh suffix to avoid evicting another connection. */
  installId: string;
}

// A failed read is not evidence of a new install. In particular, a late read
// must never change ownership halfway through a session or overwrite a saved ID.
const sessionId = generateUUID();
let firstLaunch = false;
const STORAGE_TIMEOUT_MS = 5000;
async function bounded<T>(operation: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Install storage unavailable')), STORAGE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export const useInstallIdStore = create<InstallIdState>()(
  persist(() => ({ installId: sessionId }), {
    name: 'install-id-storage',
    skipHydration: true,
    storage: createJSONStorage(() => ({
      getItem: async (key) => {
        const saved = await bounded(AsyncStorage.getItem(key));
        firstLaunch = saved === null;
        return saved;
      },
      setItem: (key, value) => bounded(AsyncStorage.setItem(key, value)),
      removeItem: (key) => AsyncStorage.removeItem(key),
    })),
    merge: (saved, current) => {
      const id = (saved as Partial<InstallIdState> | undefined)?.installId;
      return typeof id === 'string' && /^[a-zA-Z0-9_-]+$/.test(id) ? { installId: id } : current;
    },
  }),
);

/** Only an empty installation needs its generated value committed. Zustand's
 * finish listener never runs on read failure, but rehydrate itself settles. */
async function restore() {
  await useInstallIdStore.persist.rehydrate();
  if (firstLaunch && useInstallIdStore.persist.hasHydrated()) {
    await useInstallIdStore.setState({ installId: sessionId });
  }
}

/** One shared decision for sockets, HTTP submissions and queue ownership. */
export const installIdReady = restore().catch(() => {
  // If storage is unavailable, the same in-memory identity lasts until restart.
});

export function getInstallId() {
  return useInstallIdStore.getState().installId;
}
