import { hasLinkCredentials, LINK_CREDENTIAL_ERROR } from '@/utils/portable-link';

/** Resolve a model page to a reusable file link, along with any known size and folder. */

/** ComfyUI's model directories. The value is the folder under `models/`. */
export const MODEL_TYPES = [
  'checkpoints',
  'loras',
  'vae',
  'text_encoders',
  'diffusion_models',
  'clip_vision',
  'controlnet',
  'upscale_models',
  'embeddings',
] as const;

export type ModelType = (typeof MODEL_TYPES)[number] | (string & {});

export interface ResolvedModel {
  /** A URL aria2 can fetch directly. */
  url: string;
  /** Needed when the URL's basename isn't a filename — always so for Civitai. */
  filename?: string;
  /** Suggested folder, when the host tells us what the file is. */
  suggestedType?: ModelType;
  sizeBytes?: number;
  /** Shown under the field so the user can sanity-check what they pasted. */
  label?: string;
}

export class ModelUrlError extends Error {
  /** The host's HTTP status, when the host answered with an error. */
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Civitai's model `type` strings mapped onto ComfyUI's folder names. */
const CIVITAI_TYPE_TO_FOLDER: Record<string, ModelType> = {
  Checkpoint: 'checkpoints',
  LORA: 'loras',
  LoCon: 'loras',
  DoRA: 'loras',
  TextualInversion: 'embeddings',
  VAE: 'vae',
  Controlnet: 'controlnet',
  Upscaler: 'upscale_models',
};

/**
 * HuggingFace: `/blob/` is the page a human reads, `/resolve/` is the file.
 * Pure rewrite, no network needed.
 */
function resolveHuggingFace(url: URL): ResolvedModel {
  const rewritten = url.pathname.includes('/blob/') ? new URL(url.toString().replace('/blob/', '/resolve/')) : url;

  const filename = decodeURIComponent(rewritten.pathname.split('/').pop() ?? '');
  if (!filename.includes('.')) {
    throw new ModelUrlError(
      'That looks like a repository page, not a file. Open the file on Hugging Face and copy that link.',
    );
  }
  return { url: rewritten.toString(), filename, label: filename, suggestedType: folderFromPath(rewritten.pathname) };
}

/** One downloadable file of a model version or repository. */
export interface ModelFile {
  /** Civitai's file id; pins the download to this file. */
  fileId?: number;
  name: string;
  sizeBytes?: number;
  /** Civitai metadata: SafeTensor, PickleTensor, GGUF … */
  format?: string;
  /** bf16, fp16, fp8, fp32 … */
  fp?: string;
  /** full or pruned. */
  size?: string;
  /** Civitai file kind: Model, Pruned Model, Training Data, Config … */
  kind?: string;
  primary?: boolean;
  /** A URL aria2 can fetch for exactly this file. */
  url: string;
}

export interface ModelFiles {
  source: 'civitai' | 'huggingface';
  model?: string;
  version?: string;
  versionId?: string;
  /** Civitai model type (Checkpoint, LORA …). */
  type?: string;
  folder?: ModelType;
  /** Civitai base model, e.g. "Qwen Image 2.1" or "Flux.1 D". */
  baseModel?: string;
  /** Early-access versions download as an HTML page without access. */
  earlyAccess?: boolean;
  pageUrl?: string;
  files: ModelFile[];
  /** A file the link itself named (Civitai `fileId=`, an HF file URL). */
  linkedFile?: string;
  /** Exact file within this listing. A missing explicit target must never fall back to another file. */
  linkedFileIndex?: number;
}

/** Which file of several: an explicit id wins, then each metadata filter that is given. */
export interface FileChoice {
  fileId?: number;
  name?: string;
  fp?: string;
  size?: string;
  format?: string;
}

function civitaiVersionId(url: URL): string | undefined {
  return (
    url.searchParams.get('modelVersionId') ??
    url.pathname.match(/\/model-versions\/(\d+)/)?.[1] ??
    url.pathname.match(/\/api\/download\/models\/(\d+)/)?.[1] ??
    undefined
  );
}

/** A stalled host must release the busy Add form. Include the response body in the deadline. */
async function modelMetadata(url: string, headers?: Record<string, string>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const data = response.ok ? await response.json() : null;
    return { ok: response.ok, status: response.status, data };
  } catch (error) {
    if (controller.signal.aborted)
      throw new ModelUrlError('The request timed out. Check your connection and try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

async function civitaiFiles(versionId: string, apiKey?: string, linkedFileId?: string): Promise<ModelFiles> {
  const response = await modelMetadata(`https://civitai.com/api/v1/model-versions/${versionId}`, {
    Accept: 'application/json',
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
  });
  if (!response.ok) {
    throw new ModelUrlError(
      response.status === 401
        ? apiKey
          ? 'Civitai rejected the API key. Replace it in Keys & tokens.'
          : 'This model needs a Civitai API key. Add one in Keys & tokens.'
        : `Civitai returned ${response.status} for that version.`,
      response.status,
    );
  }
  const data = response.data;
  const files: ModelFile[] = (data?.files ?? []).map((file: any) => ({
    fileId: file.id,
    name: file.name,
    sizeBytes: file.sizeKB ? Math.round(file.sizeKB * 1024) : undefined,
    format: file.metadata?.format ?? undefined,
    fp: file.metadata?.fp ?? undefined,
    size: file.metadata?.size ?? undefined,
    kind: file.type ?? undefined,
    primary: !!file.primary,
    // Pinned to the file, as deploy-vast's profiles do: the bare version URL means "primary".
    url: `https://civitai.com/api/download/models/${versionId}?fileId=${file.id}`,
  }));
  const linkedFileIndex =
    linkedFileId === undefined ? undefined : files.findIndex((file) => String(file.fileId) === linkedFileId);
  const early =
    data?.availability === 'EarlyAccess' ||
    (typeof data?.earlyAccessEndsAt === 'string' && Date.parse(data.earlyAccessEndsAt) > Date.now());
  return {
    source: 'civitai',
    model: data?.model?.name,
    version: data?.name,
    versionId: String(versionId),
    type: data?.model?.type,
    folder: CIVITAI_TYPE_TO_FOLDER[data?.model?.type],
    baseModel: data?.baseModel,
    earlyAccess: early || undefined,
    pageUrl: data?.modelId ? `https://civitai.com/models/${data.modelId}?modelVersionId=${versionId}` : undefined,
    files,
    linkedFile: linkedFileIndex === undefined ? undefined : files[linkedFileIndex]?.name,
    linkedFileIndex,
  };
}

const MODEL_EXTENSIONS = /\.(safetensors|sft|gguf|ckpt|pt|pth|bin|onnx)$/i;
const FOLDER_NAMES = new Set<string>([
  ...MODEL_TYPES,
  'clip',
  'unet',
  'latent_upscale_models',
  'audio_encoders',
  'model_patches',
]);

/** Comfy-Org style repositories lay files out by ComfyUI folder; use that as the hint. */
function folderFromPath(path: string): ModelType | undefined {
  return path
    .split('/')
    .reverse()
    .find((segment) => FOLDER_NAMES.has(segment)) as ModelType | undefined;
}

async function huggingFaceFiles(url: URL, token?: string): Promise<ModelFiles> {
  // /<org>/<repo>[/(tree|blob|resolve)/<rev>/<path>]
  const [org, repo, mode, revision = 'main', ...rest] = url.pathname.split('/').filter(Boolean);
  if (!org || !repo) throw new ModelUrlError('That is not a Hugging Face repository URL.');
  const path = decodeURIComponent(rest.join('/'));
  const fileLink = (mode === 'blob' || mode === 'resolve') && MODEL_EXTENSIONS.test(path);
  const folder = fileLink ? path.split('/').slice(0, -1).join('/') : path;
  const response = await modelMetadata(
    `https://huggingface.co/api/models/${org}/${repo}/tree/${revision}${folder ? `/${folder}` : ''}?recursive=true`,
    token ? { Authorization: `Bearer ${token}` } : undefined,
  );
  if (!response.ok)
    throw new ModelUrlError(
      response.status === 401 || response.status === 403
        ? 'This repository is gated or private — add a Hugging Face token in Keys & tokens.'
        : `Hugging Face returned ${response.status} for that repository.`,
      response.status,
    );
  const entries: any[] = response.data;
  const available = entries.filter((entry) => entry.type === 'file' && MODEL_EXTENSIONS.test(entry.path));
  const files = available.map((entry) => ({
    name: entry.path.split('/').pop() as string,
    sizeBytes: entry.lfs?.size ?? entry.size,
    url: `https://huggingface.co/${org}/${repo}/resolve/${revision}/${entry.path.split('/').map(encodeURIComponent).join('/')}`,
    kind: folderFromPath(entry.path),
  }));
  return {
    source: 'huggingface',
    model: `${org}/${repo}`,
    version: revision,
    pageUrl: `https://huggingface.co/${org}/${repo}`,
    files,
    linkedFile: fileLink ? path.split('/').pop() : undefined,
    linkedFileIndex: fileLink ? available.findIndex((entry) => entry.path === path) : undefined,
  };
}

/**
 * Every downloadable file behind a Civitai or Hugging Face link
 * (`civitai:<versionId>` also works), so a caller can pick one instead of
 * taking the version's primary file.
 */
export async function listModelFiles(
  input: string,
  keys: { civitai?: string; huggingFace?: string } = {},
): Promise<ModelFiles> {
  const trimmed = input.trim();
  const shorthand = trimmed.match(/^civitai:(\d+)$/i);
  if (shorthand) return civitaiFiles(shorthand[1], keys.civitai);
  const hf = trimmed.match(/^hf:(.+)$/i);
  let url: URL;
  try {
    url = new URL(hf ? `https://huggingface.co/${hf[1]}` : trimmed);
  } catch {
    throw new ModelUrlError('That is not a valid URL.');
  }
  if (hasLinkCredentials(url)) throw new ModelUrlError(LINK_CREDENTIAL_ERROR);
  const host = url.hostname.replace(/^www\./, '');
  if (host === 'civitai.com') {
    const versionId = civitaiVersionId(url);
    if (!versionId)
      throw new ModelUrlError(
        "Pick a specific version on Civitai and copy that link — a model page alone doesn't say which version to download.",
      );
    return civitaiFiles(versionId, keys.civitai, url.searchParams.get('fileId') ?? undefined);
  }
  if (host === 'huggingface.co') return huggingFaceFiles(url, keys.huggingFace);
  throw new ModelUrlError('Only Civitai and Hugging Face links can list files.');
}

/**
 * The one file a choice selects. With no choice: the file the link named,
 * else the primary file, else the only model file. Anything still ambiguous
 * is an error that lists the candidates.
 */
export function chooseModelFile(listing: ModelFiles, choice: FileChoice = {}): ModelFile {
  let candidates = listing.files;
  if (choice.fileId !== undefined) candidates = candidates.filter((file) => file.fileId === choice.fileId);
  if (choice.name) candidates = candidates.filter((file) => file.name === choice.name);
  for (const key of ['fp', 'size', 'format'] as const) {
    const wanted = choice[key]?.toLowerCase();
    if (wanted) candidates = candidates.filter((file) => file[key]?.toLowerCase() === wanted);
  }
  const constrained = Object.values(choice).some((value) => value !== undefined);
  if (!constrained) {
    if (listing.linkedFileIndex !== undefined) {
      const linked = listing.files[listing.linkedFileIndex];
      if (!linked) throw new ModelUrlError('The selected file is no longer listed. Check its address.');
      return linked;
    }
    const primary = listing.files.find((file) => file.primary);
    if (primary) return primary;
  }
  const models = candidates.filter(
    (file) => !file.kind || /model/i.test(file.kind) || listing.source === 'huggingface',
  );
  if (models.length === 1) return models[0];
  if (candidates.length === 1) return candidates[0];
  if (!candidates.length) throw new ModelUrlError('No file matches that choice.');
  throw new ModelUrlError(
    `${candidates.length} files match; choose one: ${candidates
      .map((file) => `${file.name}${file.fileId ? ` (fileId ${file.fileId})` : ''}`)
      .join(', ')}`,
  );
}

/**
 * Civitai: a page URL carries a model id and sometimes a version id, neither of
 * which is downloadable. One API call gets the direct URL, the real filename —
 * the download endpoint's basename is just a number — and the model type,
 * which pre-fills the folder so the user doesn't have to know where a LoRA
 * goes. A `fileId=` in the link selects that file instead of the primary one.
 */
async function resolveCivitai(url: URL, apiKey?: string): Promise<ResolvedModel> {
  const versionId = civitaiVersionId(url);
  if (!versionId) {
    throw new ModelUrlError(
      "Pick a specific version on Civitai and copy that link — a model page alone doesn't say which version to download.",
    );
  }
  const listing = await civitaiFiles(versionId, apiKey, url.searchParams.get('fileId') ?? undefined);
  return toResolved(listing, chooseModelFile(listing));
}

export function toResolved(
  listing: ModelFiles,
  file: ModelFile,
): ResolvedModel & { baseModel?: string; pageUrl?: string } {
  return {
    url: file.url,
    filename: file.name,
    suggestedType: listing.folder ?? (file.kind && FOLDER_NAMES.has(file.kind) ? (file.kind as ModelType) : undefined),
    sizeBytes: file.sizeBytes,
    label: [listing.model, listing.version].filter(Boolean).join(' · ') || file.name,
    baseModel: listing.baseModel,
    pageUrl: listing.pageUrl,
  };
}

/**
 * Anything else: accept it if it plausibly points at a file. We don't try to
 * be clever about hosts we don't know.
 */
function resolveGeneric(url: URL): ResolvedModel {
  const filename = decodeURIComponent(url.pathname.split('/').pop() ?? '');
  if (!filename.includes('.')) {
    throw new ModelUrlError("That URL doesn't end in a filename — is it a direct download link?");
  }
  return { url: url.toString(), filename, label: filename };
}

export async function resolveModelUrl(input: string, civitaiApiKey?: string): Promise<ResolvedModel> {
  const trimmed = input.trim();
  if (!trimmed) throw new ModelUrlError('Enter a URL.');

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new ModelUrlError('That is not a valid URL.');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new ModelUrlError('Only http and https URLs can be downloaded.');
  }

  const host = url.hostname.replace(/^www\./, '');
  if (hasLinkCredentials(url)) throw new ModelUrlError(LINK_CREDENTIAL_ERROR);
  if (host === 'huggingface.co') return resolveHuggingFace(url);
  if (host === 'civitai.com') return resolveCivitai(url, civitaiApiKey);
  return resolveGeneric(url);
}

/** Whether a model's file is on Hugging Face, whose file links report no size of their own. */
export function isHuggingFaceUrl(url: string): boolean {
  try {
    return new URL(url).hostname.replace(/^www\./, '') === 'huggingface.co';
  } catch {
    return false;
  }
}

/**
 * The size of one Hugging Face file, from the repository's tree listing. Read once when a model is added,
 * or the first time an older model's details open; the caller caches it on the model record. Throws a
 * `ModelUrlError` (with the host's status) or a network error.
 */
export async function huggingFaceFileSize(fileUrl: string, token?: string): Promise<number | undefined> {
  const listing = await listModelFiles(fileUrl, { huggingFace: token || undefined });
  return listing.linkedFileIndex === undefined ? undefined : listing.files[listing.linkedFileIndex]?.sizeBytes;
}

/** Why a size couldn't be read, as the details sheet says it: a short reason, the cause and the way out. */
export function sizeFailure(error: unknown): {
  reason: string;
  title: string;
  body: string;
  action: 'token' | 'retry';
} {
  const status = error instanceof ModelUrlError ? error.status : undefined;
  if (status === 401 || status === 403)
    return {
      reason: 'gated repository',
      title: 'Hugging Face needs a token for this repository',
      body: `huggingface.co answered ${status}. Try a token with access to this repository.`,
      action: 'token',
    };
  if (status === 404)
    return {
      reason: 'not found',
      title: 'Hugging Face has no such file',
      body: 'The repository or the file was moved or removed. Check the model page.',
      action: 'retry',
    };
  if (error instanceof ModelUrlError)
    return { reason: 'not reported', title: 'Could not read the size', body: error.message, action: 'retry' };
  return {
    reason: 'offline',
    title: 'Could not reach Hugging Face',
    body: 'Check the connection and try again.',
    action: 'retry',
  };
}
