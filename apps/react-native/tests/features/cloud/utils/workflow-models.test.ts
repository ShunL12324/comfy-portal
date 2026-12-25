import type { EnvironmentModel, EnvironmentWorkflow } from '@/features/cloud/types';
import {
  environmentModelFile,
  extensionRepo,
  graphFiles,
  workflowLoads,
  workflowsUsingClasses,
  workflowsUsingModel,
} from '@/features/cloud/utils/workflow-models';
import type { Workflow } from '@/features/workflow/types';

const node = (class_type: string, inputs: Record<string, unknown> = {}, title?: string) => ({
  id: '',
  class_type,
  inputs,
  _meta: title ? { title } : undefined,
});

const portrait = {
  '1': node('UNETLoader', { unet_name: 'flux1-dev-fp8.safetensors', weight_dtype: 'fp8' }, 'Load Diffusion Model'),
  '2': node('DualCLIPLoader', { clip_name1: 't5xxl_fp8.safetensors', clip_name2: 'clip_l.safetensors' }),
  '9': node('LoadImage', { image: 'portrait.png' }),
  '10': node('UpscaleModelLoader', { model_name: 'upscale\\4x_Siax.pth' }),
  '12': node('ImageResizeKJ', { width: 1024, upscale_method: 'lanczos' }),
  '13': node('KSampler', { model: ['1', 0] }),
} as unknown as Workflow;

const models: EnvironmentModel[] = [
  { url: 'https://huggingface.co/acme/flux/resolve/main/flux1-dev-fp8.safetensors', type: 'diffusion_models' },
  { url: 'https://huggingface.co/acme/te/resolve/main/t5xxl_fp8.safetensors', type: 'text_encoders' },
  { url: 'https://civitai.com/api/download/models/1?fileId=2', type: 'loras', filename: 'clip_l.safetensors' },
];

const workflows: EnvironmentWorkflow[] = [
  { name: 'Portrait', data: portrait },
  { name: 'Plain', data: { '3': node('UNETLoader', { unet_name: 'other.safetensors' }) } as unknown as Workflow },
];

describe('environmentModelFile', () => {
  it('uses the filename, else the URL basename', () => {
    expect(environmentModelFile(models[0])).toBe('flux1-dev-fp8.safetensors');
    expect(environmentModelFile(models[2])).toBe('clip_l.safetensors');
    expect(environmentModelFile({ url: 'https://x.test/a/My%20Model.ckpt', type: 'checkpoints' })).toBe(
      'My Model.ckpt',
    );
  });
});

describe('graphFiles', () => {
  it('lists every model file the inputs name, once, with the node that loads it', () => {
    expect(graphFiles(portrait).map(({ file, nodeId }) => [file, nodeId])).toEqual([
      ['flux1-dev-fp8.safetensors', '1'],
      ['t5xxl_fp8.safetensors', '2'],
      ['clip_l.safetensors', '2'],
      ['upscale\\4x_Siax.pth', '10'],
    ]);
  });
});

describe('workflowLoads', () => {
  it('marks files the environment does not download', () => {
    expect(workflowLoads(portrait, models).map(({ file, inEnvironment }) => [file, inEnvironment])).toEqual([
      ['flux1-dev-fp8.safetensors', true],
      ['t5xxl_fp8.safetensors', true],
      ['clip_l.safetensors', true],
      ['upscale\\4x_Siax.pth', false],
    ]);
  });
});

describe('workflowsUsingModel', () => {
  it('finds the workflows whose inputs name the file, under a subfolder too', () => {
    expect(workflowsUsingModel(workflows, models[0])).toEqual([
      { workflow: 'Portrait', nodeId: '1', nodeTitle: 'Load Diffusion Model' },
    ]);
    expect(
      workflowsUsingModel(workflows, { url: 'https://x.test/4x_Siax.pth', type: 'upscale_models' }).map(
        (use) => use.workflow,
      ),
    ).toEqual(['Portrait']);
  });

  it('finds none for a file no workflow loads', () => {
    expect(workflowsUsingModel(workflows, { url: 'https://x.test/vae.safetensors', type: 'vae' })).toEqual([]);
  });
});

describe('workflowsUsingClasses', () => {
  it('lists the workflows with the extension nodes and their ids', () => {
    expect(workflowsUsingClasses(workflows, new Set(['ImageResizeKJ', 'GetImageSizeAndCount']))).toEqual([
      { workflow: 'Portrait', nodeIds: ['12'] },
    ]);
  });
});

describe('extensionRepo', () => {
  it('reads the owner, the name and the folder it clones into', () => {
    expect(extensionRepo('https://github.com/kijai/ComfyUI-KJNodes')).toEqual({
      owner: 'kijai',
      name: 'ComfyUI-KJNodes',
      folder: 'custom_nodes/ComfyUI-KJNodes',
    });
    expect(extensionRepo('https://github.com/rgthree/rgthree-comfy.git').name).toBe('rgthree-comfy');
  });
});
