import { peekSecret } from '@/services/secrets/vault';
import { modelHost } from '@/features/cloud/utils/environment-resources';
import {
  chooseModelFile,
  listModelFiles,
  ModelUrlError,
  resolveModelUrl,
  toResolved,
  type FileChoice,
  type ModelFiles,
} from '@/services/model-url';
import { numberFlag, PortalError, stringFlag, type Input, type Subcommand } from './core';

/** Flags shared by every command that picks one file of a version. */
export const FILE_FLAGS = ['file', 'name', 'fp', 'size', 'format'];

function keys() {
  return { civitai: peekSecret('civitai'), huggingFace: peekSecret('hf') };
}

export function fileChoice(flags: Input['flags']): FileChoice {
  return {
    fileId: numberFlag(flags, 'file'),
    name: stringFlag(flags, 'name'),
    fp: stringFlag(flags, 'fp'),
    size: stringFlag(flags, 'size'),
    format: stringFlag(flags, 'format'),
  };
}

function modelError(error: unknown): never {
  if (error instanceof ModelUrlError) throw new PortalError(4, error.message);
  throw error;
}

export async function listFiles(input: string): Promise<ModelFiles> {
  try {
    return await listModelFiles(input, keys());
  } catch (error) {
    modelError(error);
  }
}

/** What `env model add` stores for a link, after choosing the file. */
export async function resolveLink(input: string, choice: FileChoice) {
  const listable = /^(civitai|hf):/i.test(input.trim()) || modelHost(input);
  try {
    if (listable) {
      const listing = await listModelFiles(input, keys());
      return toResolved(listing, chooseModelFile(listing, choice));
    }
    if (Object.values(choice).some((value) => value !== undefined))
      throw new PortalError(2, 'file options only apply to Civitai and Hugging Face links');
    return await resolveModelUrl(input, keys().civitai);
  } catch (error) {
    modelError(error);
  }
}

/**
 * Fetch the first bytes the way the server will: a gated or early-access
 * Civitai version answers with an HTML page that looks like a finished
 * download until the GPU tries to load it.
 */
export async function checkDownload(url: string) {
  const host = new URL(url).protocol === 'https:' ? modelHost(url) : null;
  const token = host === 'civitai' ? peekSecret('civitai') : host === 'huggingface' ? peekSecret('hf') : undefined;
  const response = await fetch(url, {
    headers: { Range: 'bytes=0-511', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const type = response.headers.get('content-type') ?? '';
  const head = (await response.text()).slice(0, 64).trimStart().toLowerCase();
  if (response.status === 401 || response.status === 403)
    throw new PortalError(
      1,
      `download refused (HTTP ${response.status}): the file needs a key or access you don't have`,
    );
  if (!response.ok) throw new PortalError(1, `download check failed: HTTP ${response.status}`);
  if (type.includes('text/html') || head.startsWith('<!doctype') || head.startsWith('<html'))
    throw new PortalError(1, 'the download is an HTML page, not the file (gated or early-access version?)');
  return { ok: true, status: response.status, contentType: type || undefined };
}

export const modelCommands: Subcommand[] = [
  {
    path: ['model', 'files'],
    usage: '<url | civitai:versionId | hf:org/repo>',
    summary: 'every downloadable file of a Civitai version or Hugging Face repo',
    min: 1,
    max: 1,
    run: async ({ positional }) => listFiles(positional[0]),
  },
  {
    path: ['model', 'resolve'],
    usage: '<url> [--file ID] [--name FILE] [--fp bf16] [--size full|pruned] [--format SafeTensor] [--check]',
    summary: 'the entry env model add would store: url, filename, size, folder, base model',
    values: FILE_FLAGS,
    booleans: ['check'],
    min: 1,
    max: 1,
    run: async ({ positional, flags }) => {
      const resolved = await resolveLink(positional[0], fileChoice(flags));
      return flags.check ? { ...resolved, check: await checkDownload(resolved.url) } : resolved;
    },
  },
];
