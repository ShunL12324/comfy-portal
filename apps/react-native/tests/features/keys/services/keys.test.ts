import { generateText } from 'ai';
import { createLanguageModel } from '@/features/ai-assistant/model';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { removeKey, saveKey, storeKey, testKey } from '@/features/keys/services/keys';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { KeyCheckError, verifyCivitaiKey } from '@/services/model-hosts';
import { getRunPodBalance, RunPodError } from '@/services/runpod';
import { peekSecret } from '@/services/secrets/vault';
import { verifyApiKey } from '@/services/vast';
import { items } from '../../../support/fake-keychain';
import { resetKeys } from '../../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/utils/toast', () => ({ showToast: { error: jest.fn(), success: jest.fn(), info: jest.fn() } }));
jest.mock('@/services/vast', () => ({ ...jest.requireActual('@/services/vast'), verifyApiKey: jest.fn() }));
jest.mock('@/services/runpod', () => ({ ...jest.requireActual('@/services/runpod'), getRunPodBalance: jest.fn() }));
jest.mock('@/services/model-hosts', () => ({
  ...jest.requireActual('@/services/model-hosts'),
  verifyCivitaiKey: jest.fn(),
  verifyHuggingFaceToken: jest.fn(),
}));
jest.mock('ai', () => ({ ...jest.requireActual('ai'), generateText: jest.fn() }));
jest.mock('@/features/ai-assistant/model', () => ({
  ...jest.requireActual('@/features/ai-assistant/model'),
  createLanguageModel: jest.fn(() => 'model'),
}));

beforeEach(() => {
  jest.clearAllMocks();
  resetKeys();
  useAIAssistantStore.setState({ provider: null });
  useServersStore.setState({ servers: [] });
});

test('Save tests first: a valid key is stored with its account facts, never returned', async () => {
  (verifyApiKey as jest.Mock).mockResolvedValue({ email: 'you@example.com', balance: 22.05 });
  const result = await saveKey('vast', 'fake-vast-key-7f3a');
  expect(verifyApiKey).toHaveBeenCalledWith('fake-vast-key-7f3a');
  expect(result).toEqual({ state: 'valid', account: 'you@example.com', credit: 22.05, saved: true });
  expect(JSON.stringify(result)).not.toContain('fake-vast-key');
  expect(peekSecret('vast')).toBe('fake-vast-key-7f3a');
  expect(useKeyIndexStore.getState().entries.vast).toMatchObject({
    state: 'valid',
    lastFour: '7f3a',
    account: 'you@example.com',
    credit: 22.05,
  });
});

test('a rejected key is not stored unless the user saves it anyway', async () => {
  (getRunPodBalance as jest.Mock).mockRejectedValue(new RunPodError('RunPod rejected the request.', 401));
  const refused = await saveKey('runpod', 'fake-runpod-key-w2kt');
  expect(refused).toEqual({
    state: 'rejected',
    detail: 'RunPod answered 401: the key was revoked or mistyped.',
    saved: false,
  });
  expect(items.has('cp.secret.runpod')).toBe(false);
  expect(useKeyIndexStore.getState().entries.runpod).toBeUndefined();

  const forced = await saveKey('runpod', 'fake-runpod-key-w2kt', { force: true });
  expect(forced.saved).toBe(true);
  expect(useKeyIndexStore.getState().entries.runpod).toMatchObject({ state: 'rejected' });
});

test('a service that can’t be reached saves the key as Untested', async () => {
  (verifyCivitaiKey as jest.Mock).mockRejectedValue(new TypeError('Network request failed'));
  const result = await saveKey('civitai', 'fake-civitai-key-e9d2');
  expect(result).toMatchObject({ state: 'untested', detail: 'Couldn’t reach Civitai.', saved: true });
  expect(useKeyIndexStore.getState().entries.civitai).toMatchObject({ state: 'untested', lastFour: 'e9d2' });
});

test('Test again reads the saved key inside the service and records the verdict', async () => {
  (verifyCivitaiKey as jest.Mock).mockResolvedValueOnce({ username: 'someone' });
  await saveKey('civitai', 'fake-civitai-key-e9d2');
  (verifyCivitaiKey as jest.Mock).mockRejectedValueOnce(new KeyCheckError('Civitai rejected the key', 401));
  const result = await testKey('civitai');
  expect(verifyCivitaiKey).toHaveBeenLastCalledWith('fake-civitai-key-e9d2');
  expect(result.state).toBe('rejected');
  expect(useKeyIndexStore.getState().entries.civitai).toMatchObject({ state: 'rejected', account: 'someone' });
});

test('an AI key is tested against the model it will run', async () => {
  (generateText as jest.Mock).mockResolvedValue({ text: 'OK' });
  const result = await saveKey('ai.anthropic', 'sk-fake-anthropic-0001', {
    context: { ai: { modelName: 'claude-sonnet-4-5' } },
  });
  expect(result.state).toBe('valid');
  expect(createLanguageModel).toHaveBeenCalledWith(
    expect.objectContaining({ type: 'anthropic', modelName: 'claude-sonnet-4-5' }),
    'sk-fake-anthropic-0001',
  );
  // Nothing to test against: saved, untested.
  const untested = await saveKey('ai.openai', 'sk-fake-openai-0001');
  expect(untested).toMatchObject({ state: 'untested', saved: true });
});

test('a server token reaches its connection in memory, and leaves with Remove', async () => {
  useServersStore.setState({
    servers: [{ id: 's1', name: 'Studio', host: '10.0.0.2', port: 8188, useSSL: 'Auto', status: 'offline' }],
  });
  await storeKey('server.s1', 'fake-server-token-21b9');
  expect(useServersStore.getState().servers[0].token).toBe('fake-server-token-21b9');
  expect(useKeyIndexStore.getState().entries['server.s1']).toMatchObject({ kind: 'server', lastFour: '21b9' });
  await removeKey('server.s1');
  expect(useServersStore.getState().servers[0].token).toBeUndefined();
  expect(items.has('cp.secret.server.s1')).toBe(false);
  expect(useKeyIndexStore.getState().entries['server.s1']).toBeUndefined();
});

test('a variable keeps its name and launch switch when its value is replaced', async () => {
  await storeKey('var.NANOGPT_API_KEY', 'fake-nano-value-0001', { name: 'NANOGPT_API_KEY', sendToLaunch: true });
  await storeKey('var.NANOGPT_API_KEY', 'fake-nano-value-0002');
  expect(useKeyIndexStore.getState().entries['var.NANOGPT_API_KEY']).toMatchObject({
    name: 'NANOGPT_API_KEY',
    sendToLaunch: true,
    lastFour: '0002',
  });
});
