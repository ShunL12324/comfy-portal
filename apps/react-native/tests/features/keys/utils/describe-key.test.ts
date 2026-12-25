import { describeKey } from '@/features/keys/utils/describe-key';
import { SERVICE_KEYS, aiSecretId, serverSecretId } from '@/services/secrets/catalog';

jest.mock('@/features/ai-assistant/model', () => ({ PROVIDER_LABELS: { openai: 'OpenAI' } }));

it('keeps the four existing service key IDs and their request scopes without the launch flow', () => {
  expect(SERVICE_KEYS.map(({ id }) => id).sort()).toEqual(['civitai', 'hf', 'runpod', 'vast']);
  for (const key of SERVICE_KEYS) {
    const info = describeKey(key.id);
    expect(info.agent).toContain(key.hosts[0]);
    expect(info).not.toHaveProperty('launches');
    expect(info.group).toBe(['runpod', 'vast'].includes(key.id) ? 'Agent accounts' : 'Model downloads');
    expect(info.missing).not.toMatch(/rent|launch/i);
    if (info.group === 'Agent accounts') expect(info.removal).toContain('keep billing');
  }
});

it('keeps provider keys and server tokens separate from Agent accounts', () => {
  expect(describeKey(aiSecretId('openai'))).toMatchObject({ group: 'AI provider', service: 'OpenAI' });
  expect(describeKey(serverSecretId('saved'), { serverName: 'Studio' })).toMatchObject({
    group: 'Server tokens',
    service: 'Studio',
    noun: 'token',
  });
});
