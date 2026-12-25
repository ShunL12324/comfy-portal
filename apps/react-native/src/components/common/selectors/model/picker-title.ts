/** What a model folder's picker is titled: the value chosen, singular. */
const FOLDER_TITLES: Record<string, string> = {
  checkpoints: 'Checkpoint',
  loras: 'LoRA',
  diffusion_models: 'Diffusion model',
  unet: 'Diffusion model',
  text_encoders: 'Text encoder',
  clip: 'Text encoder',
  vae: 'VAE',
  upscale_models: 'Upscale model',
  clip_vision: 'CLIP vision model',
  controlnet: 'ControlNet',
  embeddings: 'Embedding',
};

/** "checkpoints" → "Checkpoint"; an unknown folder reads as its words, singular, in sentence case. */
export function modelPickerTitle(type: string | string[] | undefined): string {
  const folder = (Array.isArray(type) ? type[0] : type) ?? '';
  if (FOLDER_TITLES[folder]) return FOLDER_TITLES[folder];
  const words = folder.replace(/[_-]+/g, ' ').trim().replace(/s$/, '');
  if (!words) return 'Model';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function modelSearchNoun(type: string | string[]) {
  const key = Array.isArray(type) ? type[0] : type;
  switch (key) {
    case 'checkpoints':
      return 'checkpoints';
    case 'loras':
      return 'LoRAs';
    case 'clip':
    case 'text_encoders':
      return 'text encoders';
    case 'vae':
      return 'VAEs';
    case 'unet':
    case 'diffusion_models':
      return 'diffusion models';
    case 'upscale_models':
      return 'upscale models';
    default:
      return 'models';
  }
}
