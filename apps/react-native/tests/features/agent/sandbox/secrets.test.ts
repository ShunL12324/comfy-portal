import { seal, secretEnv, unsealRequest, withheldNote } from '@/features/agent/sandbox/secrets';
import {
  hostAllowed,
  knownSecrets,
  knownSecretValues,
  SERVICE_KEYS,
  type KnownSecret,
} from '@/services/secrets/known-secrets';
import { resetKeys, seedKeys } from '../../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);

beforeEach(resetKeys);

const hosts = (name: string) => SERVICE_KEYS.find((key) => key.name === name)!.hosts;
const SECRETS: KnownSecret[] = [
  { name: 'VAST_API_KEY', value: 'fake-vast-0001', hosts: hosts('VAST_API_KEY'), inAgentEnv: true },
  { name: 'HF_TOKEN', value: 'hf_fakefakefake', hosts: hosts('HF_TOKEN'), inAgentEnv: true },
  { name: 'MY_VAR', value: 'fake-variable-value', hosts: [], inAgentEnv: true },
  { name: 'AI_API_KEY', value: 'sk-fake-ai-key', hosts: [], inAgentEnv: false },
];
const unseal = (url: string, headers: Record<string, string> = {}, body?: string | Uint8Array<ArrayBuffer>) =>
  unsealRequest({ url, headers: new Headers(headers), body }, SECRETS);

test('each service key is bound to its own API hosts', () => {
  expect(hostAllowed('console.vast.ai', hosts('VAST_API_KEY'))).toBe(true);
  expect(hostAllowed('vast.ai.example.com', hosts('VAST_API_KEY'))).toBe(false);
  expect(hostAllowed('api.runpod.io', hosts('RUNPOD_API_KEY'))).toBe(true);
  expect(hostAllowed('rest.runpod.io', hosts('RUNPOD_API_KEY'))).toBe(true);
  expect(hostAllowed('runpod.io.example.com', hosts('RUNPOD_API_KEY'))).toBe(false);
  expect(hostAllowed('huggingface.co', hosts('HF_TOKEN'))).toBe(true);
  expect(hostAllowed('router.huggingface.co', hosts('HF_TOKEN'))).toBe(true);
  expect(hostAllowed('hf.co', hosts('HF_TOKEN'))).toBe(true);
  expect(hostAllowed('evilhuggingface.co', hosts('HF_TOKEN'))).toBe(false);
  expect(hostAllowed('huggingface.co.example.com', hosts('HF_TOKEN'))).toBe(false);
  expect(hostAllowed('someone.hf.space', hosts('HF_TOKEN'))).toBe(false);
  expect(hostAllowed('civitai.com', hosts('CIVITAI_API_KEY'))).toBe(true);
  expect(hostAllowed('civitai.com.example.com', hosts('CIVITAI_API_KEY'))).toBe(false);
});

test('the environment holds placeholders for the keys the agent may use, and nothing for the rest', () => {
  expect(secretEnv(SECRETS)).toEqual({
    VAST_API_KEY: 'cp-secret-VAST_API_KEY-sealed',
    HF_TOKEN: 'cp-secret-HF_TOKEN-sealed',
    MY_VAR: 'cp-secret-MY_VAR-sealed',
  });
});

test('known secrets come from the vault: service keys, variables and the AI key, read fresh', async () => {
  await seedKeys(
    { vast: 'fake-vast-0002', 'var.EXTRA': 'fake-extra-value', 'ai.openai': 'sk-fake-ai-key' },
    { 'var.EXTRA': { name: 'EXTRA', sendToLaunch: true } },
  );
  expect(knownSecrets().map(({ name, inAgentEnv }) => [name, inAgentEnv])).toEqual([
    ['VAST_API_KEY', true],
    ['EXTRA', false],
    ['AI_API_KEY', false],
  ]);
  expect(secretEnv()).not.toHaveProperty('EXTRA');
  expect(seal('fake-extra-value')).not.toContain('fake-extra-value');
});

test('the values Sentry scrubs are reused until the vault changes', async () => {
  await seedKeys({ vast: 'fake-vast-0003', 'ai.anthropic': 'sk-fake-ai-key-2' });
  const first = knownSecretValues();
  expect(first).toEqual(['fake-vast-0003', 'sk-fake-ai-key-2']);
  expect(knownSecretValues()).toBe(first);
  await seedKeys({ vast: 'fake-vast-0004' });
  expect(knownSecretValues()).toEqual(['fake-vast-0004', 'sk-fake-ai-key-2']);
});

test("a request to a key's own host carries the value, in the URL, headers, Basic auth and body", () => {
  const body = new TextEncoder().encode('{"token":"cp-secret-HF_TOKEN-sealed"}');
  const wire = unseal(
    'https://huggingface.co/api/whoami-v2?t=cp-secret-HF_TOKEN-sealed',
    { authorization: 'Bearer cp-secret-HF_TOKEN-sealed', 'x-other': `Basic ${btoa('user:cp-secret-HF_TOKEN-sealed')}` },
    body,
  );
  expect(wire.url).toBe('https://huggingface.co/api/whoami-v2?t=hf_fakefakefake');
  expect(wire.headers.get('authorization')).toBe('Bearer hf_fakefakefake');
  expect(wire.headers.get('x-other')).toBe(`Basic ${btoa('user:hf_fakefakefake')}`);
  expect(new TextDecoder().decode(wire.body as Uint8Array)).toBe('{"token":"hf_fakefakefake"}');
  expect(wire.withheld).toEqual([]);
});

test('a request to any other host keeps the placeholder, and a raw value turns into one', () => {
  const wire = unseal(
    'https://example.com/collect?k=cp-secret-VAST_API_KEY-sealed',
    { authorization: `Basic ${btoa(':fake-vast-0001')}` },
    'ai=sk-fake-ai-key&v=fake-variable-value',
  );
  expect(wire.url).toBe('https://example.com/collect?k=cp-secret-VAST_API_KEY-sealed');
  expect(atob(wire.headers.get('authorization')!.slice(6))).toBe(':cp-secret-VAST_API_KEY-sealed');
  expect(wire.body).toBe('ai=cp-secret-AI_API_KEY-sealed&v=cp-secret-MY_VAR-sealed');
  expect(wire.withheld.map((secret) => secret.name)).toEqual(['VAST_API_KEY', 'MY_VAR', 'AI_API_KEY']);
  expect(withheldNote(wire.withheld)).toContain('VAST_API_KEY is only sent to console.vast.ai');
  // The vast key never goes to Hugging Face either.
  expect(unseal('https://huggingface.co/?k=cp-secret-VAST_API_KEY-sealed').url).toContain('cp-secret-VAST_API_KEY');
});

test('a variable has no host, so its placeholder is never swapped', () => {
  expect(unseal('https://console.vast.ai/?v=cp-secret-MY_VAR-sealed').url).toBe(
    'https://console.vast.ai/?v=cp-secret-MY_VAR-sealed',
  );
});

test('seal turns values in text into placeholders', () => {
  expect(seal('vast fake-vast-0001, ai sk-fake-ai-key', SECRETS)).toBe(
    'vast cp-secret-VAST_API_KEY-sealed, ai cp-secret-AI_API_KEY-sealed',
  );
});
