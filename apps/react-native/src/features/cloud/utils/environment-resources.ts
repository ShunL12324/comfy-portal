import { displayUrl } from '@/utils/format';
import type { EnvironmentModel } from '../types';
import { environmentModelFile } from './workflow-models';

/** A model folder as the app names it: Diffusion, LoRA, Text encoder… */
export const MODEL_LABELS: Record<string, string> = {
  checkpoints: 'Checkpoint',
  loras: 'LoRA',
  diffusion_models: 'Diffusion',
  text_encoders: 'Text encoder',
  vae: 'VAE',
  upscale_models: 'Upscaler',
  clip_vision: 'CLIP vision',
  controlnet: 'ControlNet',
  embeddings: 'Embedding',
};

export function modelKindLabel(type: string): string {
  return MODEL_LABELS[type] || type;
}

export type ModelHost = 'huggingface' | 'civitai' | null;

/** The model host a URL belongs to, when it is one the app knows. */
export function modelHost(url: string): ModelHost {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host === 'huggingface.co' ? 'huggingface' : host === 'civitai.com' ? 'civitai' : null;
  } catch {
    return null;
  }
}

/** The host as a name in a meta line: Hugging Face, Civitai, or the bare host of a direct link. */
export function modelHostName(model: EnvironmentModel): string {
  // A portable record may carry a separate landing page. It cannot vouch
  // for the origin of a download hosted somewhere else.
  const host = modelHost(model.url);
  if (host === 'huggingface') return 'Hugging Face';
  if (host === 'civitai') return 'Civitai';
  return displayUrl(model.url).host;
}

/**
 * How a model's details name it. A Civitai model is its model and version ("Flux Detailer · v2.0"), its file a
 * property; anything else is its file, whose name truncates in the middle so the extension stays in view.
 */
export function modelTitle(model: EnvironmentModel): { title: string; isFile: boolean } {
  if (modelHost(model.url) === 'civitai' && model.label) return { title: model.label, isFile: false };
  return { title: environmentModelFile(model), isFile: true };
}

export interface SizeFailure {
  reason: string;
  title: string;
  body: string;
  action: 'token' | 'retry';
}

export type ModelSize =
  | { state: 'known'; bytes: number }
  | { state: 'loading' }
  | { state: 'unknown'; reason: string; failure?: SizeFailure };

/**
 * What a model's Size row shows: the cached size; a skeleton while a Hugging Face size can still be read; the
 * failure's reason once a read failed; otherwise "not reported" (a direct link, a Civitai file without one).
 */
export function modelSizeState({
  sizeBytes,
  readable,
  failure,
}: {
  sizeBytes?: number;
  readable: boolean;
  failure?: SizeFailure;
}): ModelSize {
  if (sizeBytes !== undefined && Number.isFinite(sizeBytes)) return { state: 'known', bytes: sizeBytes };
  if (failure) return { state: 'unknown', reason: failure.reason, failure };
  if (readable) return { state: 'loading' };
  return { state: 'unknown', reason: 'not reported' };
}

/** The page a person reads about the model, when its host has one: the pasted page, or the repository. */
export function modelPage(model: EnvironmentModel): string | undefined {
  const page = model.pageUrl || model.url;
  const host = modelHost(page);
  if (!host) return undefined;
  if (host === 'huggingface' && page === model.url) return `https://huggingface.co/${displayUrl(page).short}`;
  return page;
}
