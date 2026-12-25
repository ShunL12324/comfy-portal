import { serverSecretId, secretKind, secretSubject } from '@/services/secrets/catalog';
import { sameConnection, sameServerAddress } from '@/features/server/utils/connection-identity';

const a = { id: 'server.42', host: 'a', port: 8188, useSSL: 'Auto' as const };
it('keeps the original id for workflows and unedited connections, and isolates each subsequent address', () => {
  const initial = serverSecretId(a.id);
  const b = serverSecretId(a.id, 'destination-1');
  const returned = serverSecretId(a.id, 'destination-2');
  expect(initial).toBe('server.server.42');
  expect(new Set([initial, b, returned]).size).toBe(3);
  for (const id of [initial, b, returned]) {
    expect(secretSubject(id)).toBe(a.id);
    expect(secretKind(id)).toBe('server');
  }
  expect(secretSubject('ai.custom.opaque')).toBe('custom');
  expect(secretSubject('var.EXTRA.slot.test')).toBe('EXTRA.slot.test');
});
it('distinguishes A to B to A even when no token was set', () => {
  const returned = { ...a, tokenSlot: 'new' };
  expect(sameServerAddress(a, returned)).toBe(true);
  expect(sameConnection(a, returned)).toBe(false);
  expect(sameConnection(returned, { ...returned })).toBe(true);
  expect(sameConnection(returned, { ...returned, token: 'test-only' })).toBe(false);
});
