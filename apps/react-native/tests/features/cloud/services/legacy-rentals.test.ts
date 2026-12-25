import AsyncStorage from '@react-native-async-storage/async-storage';
import { markRentalsReviewed, unreviewedRentals } from '@/features/cloud/services/legacy-rentals';

const seed = (key: string, state: unknown) => AsyncStorage.setItem(key, JSON.stringify({ state, version: 0 }));

beforeEach(async () => {
  await AsyncStorage.clear();
});

test('fresh installs, manual connections and negative receipts get no notice', async () => {
  expect(await unreviewedRentals()).toBeNull();
  await seed('servers-storage', { servers: [{ id: 'studio', host: 'localhost' }] });
  await seed('cp-launch-requests-v1', { requests: [{ state: 'not-created', label: 'cp:negative' }] });
  expect(await unreviewedRentals()).toBeNull();
});

test('existing connections, orders and interrupted requests produce one local reminder with no credentials', async () => {
  await seed('servers-storage', {
    servers: [{ cloud: { instanceId: 42 } }, { cloud: { instanceId: 90, provider: 'vast' } }],
  });
  await seed('gpu-provisioning', {
    launches: [
      { instanceId: '42', stage: 'ready', token: 'never-display' },
      { instanceId: '80', provider: 'vast', stage: 'failed' },
      { instanceId: '42', provider: 'runpod', stage: 'installing' },
    ],
  });
  await seed('cp-launch-requests-v1', {
    requests: [
      { label: 'cp:waiting', hardware: { provider: 'runpod' }, state: 'uncertain', token: 'never-display' },
      { label: 'cp:ordered', hardware: { provider: 'vast' }, receipt: { instanceId: '80' } },
    ],
  });
  const original = await AsyncStorage.getItem('gpu-provisioning');
  const snapshot = await unreviewedRentals();
  expect(snapshot).toEqual({ vast: ['42', '80', '90'], runpod: ['42', 'cp:waiting'], unreadable: false });
  expect(await unreviewedRentals()).toEqual(snapshot);
  await markRentalsReviewed(snapshot!);
  expect(await unreviewedRentals()).toBeNull();
  expect(await AsyncStorage.getItem('gpu-provisioning')).toBe(original);
  await seed('servers-storage', { servers: [{ cloud: { instanceId: 100 } }] });
  expect(await unreviewedRentals()).toMatchObject({ vast: ['100', '42', '80'] });
});

test('a damaged file does not hide other saved references or trigger recovery', async () => {
  await AsyncStorage.setItem('gpu-provisioning', 'invalid');
  await seed('cp-launch-requests-v1', { requests: [{ label: 'cp:old', state: 'requesting' }] });
  expect(await unreviewedRentals()).toEqual({ vast: ['cp:old'], runpod: [], unreadable: true });
  expect(await AsyncStorage.getItem('gpu-provisioning')).toBe('invalid');
});
