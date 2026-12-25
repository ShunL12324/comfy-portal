import { emptyConnection, legacyConnectionNotice, validateConnection } from '@/features/server/utils/connection-form';

const connection = { name: ' Studio ', host: ' studio.local:8188 ' };

test('trims the name and address before saving and probes a numeric port', () => {
  expect(validateConnection(connection).connection).toEqual({
    name: 'Studio',
    host: 'studio.local',
    port: 8188,
    useSSL: 'Auto',
  });
  expect(validateConnection({ ...connection, host: 'render' }).connection?.host).toBe('render');
  expect(validateConnection({ ...connection, host: '10.0.0.4' }).connection?.host).toBe('10.0.0.4');
});

test('requires only the address', () => {
  const draft = validateConnection({ ...emptyConnection, name: '   ' });
  expect(draft.connection).toBeUndefined();
  expect(draft.errors).toEqual({ name: '', host: 'Host is required' });
});

test.each(['8188x', '1.9', '1e4', '+81', '8 8'])(
  'rejects malformed port %s instead of saving the numeric prefix',
  (port) => {
    expect(validateConnection({ ...connection, host: 'studio.local:' + port }).errors.host).toBe(
      'Port must be a number',
    );
  },
);

test.each(['0', '65536'])('rejects out-of-range port %s', (port) => {
  expect(validateConnection({ ...connection, host: 'studio.local:' + port }).errors.host).toBe(
    'Port must be between 1 and 65535',
  );
});

test.each(['192.168.1.256', '3000.1.1.1'])('rejects invalid IPv4 address %s', (host) => {
  expect(validateConnection({ ...connection, host }).errors.host).toBe('Invalid IP address');
});

test.each([
  'ftp://studio.local',
  '-studio.local',
  'a..b',
  'a.b-',
  'a.test:1:2',
  'https://user:pwd@studio.local',
  'a.test/path',
  'a.test?token=fake',
  'a.test#fragment',
])('rejects invalid host %s', (host) => {
  expect(validateConnection({ ...connection, host }).errors.host).toBe('Invalid host or IP address');
});

test('only a legacy rental warns that local removal cannot stop billing, with its exact provider and id', () => {
  const cloud = { instanceId: '8130', startedAt: 0, pricePerHour: 1 };
  expect(legacyConnectionNotice(undefined)).toBeUndefined();
  expect(legacyConnectionNotice({ ...cloud, provider: 'runpod' })).toContain('#8130 at RunPod');
  expect(legacyConnectionNotice({ ...cloud, provider: 'vast' })).toContain('#8130 at Vast.ai');
});

test.each([
  ['studio.local', 'Studio', 'studio.local', 8188, 'Auto'],
  ['http://render/', 'Render', 'render', 80, 'Auto'],
  ['https://render/', 'Render', 'render', 443, 'Always'],
  ['https://studio.local:8433/', 'Studio', 'studio.local', 8433, 'Always'],
  ['127.0.0.1:8288', '127.0.0.1', '127.0.0.1', 8288, 'Auto'],
  ['[::1]:8288', '[::1]', '[::1]', 8288, 'Auto'],
])('accepts %s without a separate name or port field', (input, name, host, port, useSSL) => {
  expect(validateConnection({ host: String(input), name: ' ' }).connection).toEqual({ name, host, port, useSSL });
});
