import type { EnvironmentModel } from '@/features/cloud/types';
import {
  modelHostName,
  modelKindLabel,
  modelPage,
  modelSizeState,
  modelTitle,
} from '@/features/cloud/utils/environment-resources';

const hf: EnvironmentModel = {
  url: 'https://huggingface.co/acme/flux-fp8/resolve/main/flux1-dev-fp8.safetensors',
  pageUrl: 'https://huggingface.co/acme/flux-fp8/blob/main/flux1-dev-fp8.safetensors',
  type: 'diffusion_models',
  filename: 'flux1-dev-fp8.safetensors',
  label: 'flux1-dev-fp8.safetensors',
};
const civitai: EnvironmentModel = {
  url: 'https://civitai.com/api/download/models/678?fileId=9',
  pageUrl: 'https://civitai.com/models/12345?modelVersionId=678',
  type: 'loras',
  filename: 'detailer_v2.safetensors',
  label: 'Detailer · v2.0',
  sizeBytes: 171_966_464,
};
const direct: EnvironmentModel = { url: 'https://files.example.test/models/ae.safetensors', type: 'vae' };

describe('model identity', () => {
  it('names a Civitai model by model and version, anything else by its file', () => {
    expect(modelTitle(civitai)).toEqual({ title: 'Detailer · v2.0', isFile: false });
    expect(modelTitle(hf)).toEqual({ title: 'flux1-dev-fp8.safetensors', isFile: true });
    expect(modelTitle(direct)).toEqual({ title: 'ae.safetensors', isFile: true });
  });

  it('names the host in words', () => {
    expect(modelHostName(hf)).toBe('Hugging Face');
    expect(modelHostName(civitai)).toBe('Civitai');
    expect(modelHostName(direct)).toBe('files.example.test');
    const landing = { ...direct, pageUrl: civitai.pageUrl, label: civitai.label };
    expect(modelHostName(landing)).toBe('files.example.test');
    expect(modelTitle(landing)).toEqual({ title: 'ae.safetensors', isFile: true });
  });

  it('labels the folder, falling back to its name', () => {
    expect(modelKindLabel('diffusion_models')).toBe('Diffusion');
    expect(modelKindLabel('unet')).toBe('unet');
  });
});

describe('modelPage', () => {
  it('opens the pasted page, the repository for a bare file link, and nothing for a direct link', () => {
    expect(modelPage(hf)).toBe(hf.pageUrl);
    expect(modelPage({ ...hf, pageUrl: undefined })).toBe('https://huggingface.co/acme/flux-fp8');
    expect(modelPage(civitai)).toBe(civitai.pageUrl);
    expect(modelPage(direct)).toBeUndefined();
  });
});

describe('modelSizeState', () => {
  const failure = { reason: 'gated repository', title: 'Gated', body: 'Add a token.', action: 'token' as const };

  it('shows a cached size', () => {
    expect(modelSizeState({ sizeBytes: 12, readable: false })).toEqual({ state: 'known', bytes: 12 });
  });

  it('breathes while a Hugging Face size can still be read', () => {
    expect(modelSizeState({ readable: true })).toEqual({ state: 'loading' });
  });

  it('says why after a failed read', () => {
    expect(modelSizeState({ readable: true, failure })).toEqual({
      state: 'unknown',
      reason: 'gated repository',
      failure,
    });
  });

  it('is unknown, not reported, where no host can say', () => {
    expect(modelSizeState({ readable: false })).toEqual({ state: 'unknown', reason: 'not reported' });
  });
});
