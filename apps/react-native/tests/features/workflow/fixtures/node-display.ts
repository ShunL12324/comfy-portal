import type { NodeIO, NodeSchema } from '@/services/node-schema';
import type { Node, Workflow } from '@/features/workflow/types';

/** A hand-written fake workflow: a Flux-style graph with an upscale subgraph (12) and one nested in it (12:7). */
export function fakeWorkflow(): Workflow {
  const node = (id: string, class_type: string, inputs: Node['inputs'], title?: string): [string, Node] => [
    id,
    { id, class_type, inputs, _meta: title ? { title } : undefined },
  ];
  return Object.fromEntries([
    node('1', 'UNETLoader', { unet_name: 'fake-unet.safetensors', weight_dtype: 'default' }, 'Load Diffusion Model'),
    node('2', 'DualCLIPLoader', { clip_name1: 'a.safetensors', clip_name2: 'b.safetensors', type: 'flux' }),
    node('3', 'VAELoader', { vae_name: 'fake-vae.safetensors' }, 'Load VAE'),
    node(
      '4',
      'LoraLoaderModelOnly',
      { model: ['1', 0], lora_name: 'one.safetensors', strength_model: 0.8 },
      'Detail LoRA',
    ),
    node(
      '5',
      'LoraLoaderModelOnly',
      { model: ['4', 0], lora_name: 'two.safetensors', strength_model: 0.6 },
      'Film look',
    ),
    node('6', 'CLIPTextEncode', { clip: ['2', 0], text: 'a fake prompt' }, 'Prompt'),
    node('7', 'FluxGuidance', { conditioning: ['6', 0], guidance: 3.5 }),
    node('9', 'EmptySD3LatentImage', { width: 1024, height: 1024, batch_size: 1 }, 'Size'),
    node('10', 'KSampler', {
      model: ['5', 0],
      positive: ['7', 0],
      negative: ['7', 0],
      latent_image: ['9', 0],
      seed: 1,
      steps: 20,
    }),
    node('11', 'VAEDecode', { samples: ['10', 0], vae: ['3', 0] }),
    node('12:1', 'UpscaleModelLoader', { model_name: 'fake-4x.pth' }),
    node('12:2', 'ImageUpscaleWithModel', { upscale_model: ['12:1', 0], image: ['11', 0] }),
    node('12:3', 'ImageScaleBy', { image: ['12:2', 0], upscale_method: 'lanczos', scale_by: 0.5 }),
    node('12:7:1', 'ImageSharpen', { image: ['12:3', 0], sharpen_radius: 1 }),
    node('12:7:2', 'ImageBlend', { image1: ['12:7:1', 0], image2: ['12:3', 0], blend_factor: 0.3 }),
    node('13', 'SaveImage', { images: ['12:7:2', 0], filename_prefix: 'fake' }),
    node('14', 'PreviewImage', { images: ['11', 0] }),
  ]);
}

const socket = (name: string, type: string, required = true) => ({ name, type, required, widget: false });
const widget = (name: string, type = 'INT') => ({ name, type, required: true, widget: true });
const io = (inputs: NodeIO['inputs'], outputs: string[], outputNode = false): NodeIO => ({
  inputs,
  outputs,
  outputNode,
});

export const FAKE_IO: Record<string, NodeIO> = {
  UNETLoader: io([widget('unet_name', 'COMBO'), widget('weight_dtype', 'COMBO')], ['MODEL']),
  DualCLIPLoader: io([widget('clip_name1', 'COMBO'), widget('clip_name2', 'COMBO'), widget('type', 'COMBO')], ['CLIP']),
  VAELoader: io([widget('vae_name', 'COMBO')], ['VAE']),
  LoraLoaderModelOnly: io(
    [socket('model', 'MODEL'), widget('lora_name', 'COMBO'), widget('strength_model', 'FLOAT')],
    ['MODEL'],
  ),
  LoraLoader: io(
    [socket('model', 'MODEL'), socket('clip', 'CLIP'), widget('lora_name', 'COMBO'), widget('strength_model', 'FLOAT')],
    ['MODEL', 'CLIP'],
  ),
  CLIPTextEncode: io([socket('clip', 'CLIP'), widget('text', 'STRING')], ['CONDITIONING']),
  FluxGuidance: io([socket('conditioning', 'CONDITIONING'), widget('guidance', 'FLOAT')], ['CONDITIONING']),
  EmptySD3LatentImage: io([widget('width'), widget('height'), widget('batch_size')], ['LATENT']),
  KSampler: io(
    [
      socket('model', 'MODEL'),
      socket('positive', 'CONDITIONING'),
      socket('negative', 'CONDITIONING'),
      socket('latent_image', 'LATENT'),
      widget('seed'),
      widget('steps'),
    ],
    ['LATENT'],
  ),
  VAEDecode: io([socket('samples', 'LATENT'), socket('vae', 'VAE')], ['IMAGE']),
  UpscaleModelLoader: io([widget('model_name', 'COMBO')], ['UPSCALE_MODEL']),
  ImageUpscaleWithModel: io([socket('upscale_model', 'UPSCALE_MODEL'), socket('image', 'IMAGE')], ['IMAGE']),
  ImageScaleBy: io(
    [socket('image', 'IMAGE'), widget('upscale_method', 'COMBO'), widget('scale_by', 'FLOAT')],
    ['IMAGE'],
  ),
  ImageSharpen: io([socket('image', 'IMAGE'), widget('sharpen_radius')], ['IMAGE']),
  ImageBlend: io([socket('image1', 'IMAGE'), socket('image2', 'IMAGE'), widget('blend_factor', 'FLOAT')], ['IMAGE']),
  SaveImage: io([socket('images', 'IMAGE'), widget('filename_prefix', 'STRING')], [], true),
  PreviewImage: io([socket('images', 'IMAGE')], [], true),
};

export const fakeIO = (node: Node) => FAKE_IO[node.class_type];

/** Schemas for the fake classes: link sockets and widgets, as `normalizeSchema` would give them. */
export function fakeSchema(classType: string): NodeSchema | null {
  const nodeIO = FAKE_IO[classType];
  if (!nodeIO) return null;
  return {
    inputs: Object.fromEntries(
      nodeIO.inputs.map((input) => [input.name, input.widget ? { kind: 'int' as const } : { kind: 'link' as const }]),
    ),
    io: nodeIO,
  };
}
