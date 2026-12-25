import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { exportEnvironment } from '@/features/cloud/utils/environment-io';
import { LEGACY_TEMPLATES_KEY, migrateEnvironments } from '@/services/storage-migration-stores';
import { emptyPhase } from '@/services/storage-migration-types';

jest.mock('@/features/workflow/stores/workflow-store', () => ({}));

test('migration reads legacy environment links locally without exposing them in its report or a subsequent export', async () => {
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({ environments: [] });
  const old = {
    id: 'old-id',
    name: 'Legacy',
    models: [{ type: 'vae', url: 'https://example.com/a.sft?token=old-credential' }],
    extensions: ['https://github.com/o/r?access_token=old-credential'],
  };
  const raw = JSON.stringify({ state: { templates: [old] } });
  await AsyncStorage.setItem(LEGACY_TEMPLATES_KEY, raw);
  const report = emptyPhase();
  await migrateEnvironments(report);
  expect(report).toMatchObject({ migrated: 1, failures: [] });
  expect(JSON.stringify(report)).not.toContain('old-credential');
  const migrated = useEnvironmentStore.getState().getEnvironment(old.id)!;
  expect(migrated).toMatchObject(old);
  expect(() => exportEnvironment(migrated)).toThrow(/Remove credentials/);
  expect(await AsyncStorage.getItem(LEGACY_TEMPLATES_KEY)).toBe(raw);
  expect(useEnvironmentStore.getState().getEnvironment(old.id)).toEqual(migrated);
});
