/**
 * An in-memory keychain for tests, standing in for `@/services/secure-store`. Values are fake. It imports
 * nothing from the app, so the mock can load it while the vault is still being loaded:
 *
 *   jest.mock('@/services/secure-store', () => jest.requireActual('<relative path>/support/fake-keychain').secureStoreModule);
 *
 * tests/support/keys.ts seeds and resets keys through the real vault on top of it.
 */

export const items = new Map<string, string>();
/** Make the next keychain calls fail: `read` as a locked keychain, `write` as a refused write, `keep` as a write that doesn't stick. */
export const failures = { read: false, write: false, keep: false };

export const secureStoreModule = {
  secureStorage: {
    getItem: async (name: string) => items.get(name) ?? null,
    setItem: async (name: string, value: string) => {
      items.set(name, value);
    },
    removeItem: async (name: string) => {
      items.delete(name);
    },
  },
  keychain: {
    read: async (name: string) => {
      if (failures.read) throw new Error('keychain locked');
      return items.get(name) ?? null;
    },
    write: async (name: string, value: string) => {
      if (failures.write) throw new Error('keychain refused the write');
      if (!failures.keep) items.set(name, value);
    },
    remove: async (name: string) => {
      items.delete(name);
    },
  },
  isSecureStorageAvailable: async () => true,
};
