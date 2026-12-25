import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import {
  huggingFaceFileSize,
  listModelFiles,
  ModelUrlError,
  resolveModelUrl,
  toResolved,
  type ResolvedModel,
} from '@/services/model-url';
import { peekSecret } from '@/services/secrets/vault';
import { hasLinkCredentials, LINK_CREDENTIAL_ERROR } from '@/utils/portable-link';
import { modelHost, type ModelHost } from '../utils/environment-resources';

function noteRefusal(error: unknown, id: 'civitai' | 'hf', sent: boolean, host: string) {
  if (sent && error instanceof ModelUrlError && error.status === 401)
    useKeyIndexStore.getState().markRejected(id, host + ' answered 401: the key was revoked or mistyped.');
}

export type ModelSource = Exclude<ModelHost, null> | 'direct';
export interface ModelReview {
  pageUrl: string;
  files: (ResolvedModel & { filename: string; description?: string })[];
  selected?: number;
}

export function repositoryAddress(input: string, host: 'huggingface.co' | 'github.com') {
  const text = input.trim();
  return /^[\w.-]+\/[\w.-]+\/?$/.test(text) ? 'https://' + host + '/' + text : text;
}

function linkAddress(source: ModelSource, input: string) {
  const address = source === 'huggingface' ? repositoryAddress(input, 'huggingface.co') : input.trim();
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new ModelUrlError('Check the source and address.');
  }
  if (hasLinkCredentials(url)) throw new ModelUrlError(LINK_CREDENTIAL_ERROR);
  if (!/^https?:$/.test(url.protocol) || (modelHost(address) ?? 'direct') !== source) {
    throw new ModelUrlError('Make sure the address matches the selected source.');
  }
  return url;
}

/** Look up only the selected provider, only on Review. The chosen file is never inferred from a basename shared by two paths. */
export async function reviewModelLink(source: ModelSource, input: string): Promise<ModelReview> {
  const url = linkAddress(source, input);
  const pageUrl = url.toString();
  if (source === 'direct') {
    const file = await resolveModelUrl(pageUrl);
    if (!file.filename) throw new ModelUrlError('Use a direct download link with a filename.');
    return { pageUrl, files: [{ ...file, filename: file.filename }], selected: 0 };
  }
  const id = source === 'huggingface' ? 'hf' : 'civitai';
  const key = peekSecret(id);
  try {
    const listing = await listModelFiles(pageUrl, id === 'hf' ? { huggingFace: key } : { civitai: key });
    if (!listing.files.length) throw new ModelUrlError('No model files found. Check the repository or version.');
    const preferred = listing.linkedFileIndex ?? listing.files.findIndex((file) => file.primary);
    if (listing.linkedFileIndex === -1)
      throw new ModelUrlError('The selected file is no longer listed. Check its address.');
    const files = listing.files.map((file) => {
      const resolved = toResolved(listing, file);
      const description =
        source === 'huggingface'
          ? decodeURIComponent(new URL(file.url).pathname.split('/').slice(5, -1).join('/'))
          : [file.fp, file.format, file.fileId === undefined ? undefined : '#' + file.fileId]
              .filter(Boolean)
              .join(' · ');
      return { ...resolved, filename: file.name, description };
    });
    return { pageUrl, files, selected: preferred >= 0 ? preferred : files.length === 1 ? 0 : undefined };
  } catch (error) {
    noteRefusal(error, id, !!key, source === 'civitai' ? 'Civitai' : 'Hugging Face');
    throw error;
  }
}

/** One read of a Hugging Face file's size, with the saved token; a listing without one is a failure that says so. */
export async function readHuggingFaceSize(url: string): Promise<number> {
  const token = peekSecret('hf');
  try {
    const bytes = await huggingFaceFileSize(url, token);
    if (bytes === undefined) throw new ModelUrlError('Hugging Face lists no size for this file.');
    return bytes;
  } catch (error) {
    noteRefusal(error, 'hf', !!token, 'Hugging Face');
    throw error;
  }
}
