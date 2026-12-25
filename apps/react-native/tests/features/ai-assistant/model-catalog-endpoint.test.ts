import { getCatalogModels, refreshEndpointModels } from '@/features/ai-assistant/model-catalog';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { resetKeys, seedKeys } from '../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../support/fake-keychain').secureStoreModule);

beforeEach(resetKeys);
afterEach(() => jest.restoreAllMocks());

test('an OpenAI-compatible provider lists what its own endpoint serves, with its saved key', async () => {
  await seedKeys({ 'ai.openai-compatible': 'key-1-fake-value' });
  useAIAssistantStore.setState({
    provider: {
      id: 'old',
      type: 'openai-compatible',
      name: 'Local',
      endpointUrl: 'https://nano-gpt.com/api/v1',
      modelName: 'model',
      temperature: 0.7,
    },
    endpointKeys: {},
  });
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(
      JSON.stringify({
        data: [
          { id: 'z-ai/glm-5', name: 'GLM 5', context_length: 200000, supported_parameters: ['tools', 'temperature'] },
          { id: 'text-only/old', name: 'Old', supported_parameters: ['temperature'] },
          { id: 'plain-model' },
        ],
      }),
    ),
  );
  expect(getCatalogModels('openai-compatible', 'https://nano-gpt.com/api/v1')).toEqual([]);
  const models = await refreshEndpointModels('https://nano-gpt.com/api/v1/');
  expect(fetchMock).toHaveBeenCalledWith('https://nano-gpt.com/api/v1/models', {
    headers: { Authorization: 'Bearer key-1-fake-value' },
  });
  expect(models.map((model) => model.id)).toEqual(['z-ai/glm-5', 'plain-model']);
  expect(getCatalogModels('openai-compatible', 'https://nano-gpt.com/api/v1')).toEqual(models);
  expect(getCatalogModels('openai-compatible', 'https://other.example/v1')).toEqual([]);
});

test('an endpoint that refuses the request says so', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 401 }));
  await expect(refreshEndpointModels('https://x.example/v1')).rejects.toThrow('HTTP 401 for /models');
});
