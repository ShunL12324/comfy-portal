import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

const app = join(__dirname, '../../../src/app');

test('retired machine management screens are no longer reachable by deep link', () => {
  expect(existsSync(join(app, 'cloud'))).toBe(false);
  expect(existsSync(join(app, 'settings/cloud-instances.tsx'))).toBe(false);
  expect(readFileSync(join(app, 'templates/[id].tsx'), 'utf8')).not.toMatch(/cloud\/launch|Create instance/);
});

test('app startup only reads legacy records and has no rental poller or provisioning stores', () => {
  const root = readFileSync(join(app, '_layout.tsx'), 'utf8');
  expect(root).toContain('LegacyRentalNotice');
  expect(root).not.toMatch(/useLaunchPoller|provisioning-store|launch-request-store/);
  for (const module of [
    'hooks/use-launch-poller',
    'services/provision',
    'services/instance-destruction',
    'services/runtime',
    'stores/provisioning-store',
    'stores/launch-request-store',
  ])
    expect(existsSync(join(app, '..', 'features/cloud', module + '.ts'))).toBe(false);
});

test('bundled provider clients expose only existing key checks and errors', () => {
  expect(Object.keys(jest.requireActual('@/services/vast')).sort()).toEqual(['VastError', 'verifyApiKey']);
  expect(Object.keys(jest.requireActual('@/services/runpod')).sort()).toEqual(['RunPodError', 'getRunPodBalance']);
});
