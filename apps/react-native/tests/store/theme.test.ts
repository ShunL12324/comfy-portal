import AsyncStorage from '@react-native-async-storage/async-storage';
import { useThemeStore } from '@/store/theme';

const storageKey = 'theme-storage';

beforeEach(async () => {
  await AsyncStorage.clear();
  useThemeStore.setState(useThemeStore.getInitialState(), true);
});

it('opens a fresh install with light content and keeps explicit choices', async () => {
  expect(useThemeStore.getInitialState().preference).toBe('light');
  useThemeStore.getState().setPreference('system');
  expect(JSON.parse((await AsyncStorage.getItem(storageKey))!)).toEqual({
    state: { preference: 'system' },
    version: 1,
  });
});

it.each(['light', 'dark', 'system'])(
  'restores the saved %s choice from old and current records',
  async (preference) => {
    for (const version of [0, 1]) {
      await AsyncStorage.setItem(storageKey, JSON.stringify({ version, state: { preference } }));
      await useThemeStore.persist.rehydrate();
      expect(useThemeStore.getState().preference).toBe(preference);
      expect(typeof useThemeStore.getState().setPreference).toBe('function');
    }
  },
);

it('ignores an invalid preference without allowing saved fields to overwrite actions', async () => {
  await AsyncStorage.setItem(
    storageKey,
    JSON.stringify({ version: 1, state: { preference: 'other', setPreference: 0 } }),
  );
  await useThemeStore.persist.rehydrate();
  expect(useThemeStore.getState().preference).toBe('light');
  expect(typeof useThemeStore.getState().setPreference).toBe('function');
});
