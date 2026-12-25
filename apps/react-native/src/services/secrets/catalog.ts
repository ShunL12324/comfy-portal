/**
 * The names of every secret the vault holds, and what the app knows about each service's key. No values:
 * the UI may read all of this.
 *
 * A secret's id is its keychain item's name after `cp.secret.`: `vast`, `runpod`, `hf` and `civitai` for the
 * four services, AI keys by provider type (with an opaque suffix for a custom endpoint), `server.<server id>` for a ComfyUI
 * server’s token (with an opaque suffix after a change of address) and `var.<NAME>` for a server variable.
 */

export type ServiceKeyId = 'vast' | 'runpod' | 'hf' | 'civitai';
export type SecretId = ServiceKeyId | `ai.${string}` | `server.${string}` | `var.${string}`;
export type SecretKind = 'service' | 'ai' | 'server' | 'variable';

export interface ServiceKey {
  id: ServiceKeyId;
  /** Its placeholder in the agent’s shell. */
  envName: 'VAST_API_KEY' | 'RUNPOD_API_KEY' | 'HF_TOKEN' | 'CIVITAI_API_KEY';
  /** The service as its owner spells it. */
  service: string;
  /** The provider's own term: "Vast.ai API key", "Hugging Face token". */
  title: string;
  monogram: string;
  group: 'Agent accounts' | 'Model downloads';
  /** Where the agent's requests may carry it (decision 9.3: the built-in services, by placeholder). */
  hosts: readonly string[];
  /** On a missing row: what adding it unlocks. */
  unlocks: string;
  /** In the setup sheet: what the key can do, in one sentence. */
  power: string;
  /** "Used for" in the details. */
  usedFor: string;
  /** Where the user creates one. */
  keyPage: { url: string; label: string };
}

export const SERVICE_KEYS: readonly ServiceKey[] = [
  {
    id: 'vast',
    envName: 'VAST_API_KEY',
    service: 'Vast.ai',
    title: 'Vast.ai API key',
    monogram: 'VA',
    group: 'Agent accounts',
    hosts: ['console.vast.ai'],
    unlocks: 'Agent access to Vast.ai',
    power: 'Allows Agent to call Vast.ai on your behalf. Depending on its permissions, this key can spend your credit.',
    usedFor: 'Agent requests to your account',
    keyPage: { url: 'https://cloud.vast.ai/manage-keys/', label: 'Create a key on Vast.ai' },
  },
  {
    id: 'runpod',
    envName: 'RUNPOD_API_KEY',
    service: 'RunPod',
    title: 'RunPod API key',
    monogram: 'RP',
    group: 'Agent accounts',
    hosts: ['api.runpod.io', 'rest.runpod.io'],
    unlocks: 'Agent access to RunPod',
    power: 'Allows Agent to call RunPod on your behalf. Depending on its permissions, this key can spend your credit.',
    usedFor: 'Agent requests to your account',
    keyPage: { url: 'https://www.runpod.io/console/user/settings', label: 'Create a key in RunPod settings' },
  },
  {
    id: 'hf',
    envName: 'HF_TOKEN',
    service: 'Hugging Face',
    title: 'Hugging Face token',
    monogram: 'HF',
    group: 'Model downloads',
    // Subdomains too (router., datasets-server.); hf.space hosts other people's apps and is not on the list.
    hosts: ['huggingface.co', '*.huggingface.co', 'hf.co', '*.hf.co'],
    unlocks: 'only gated repositories need it',
    power: 'Reads gated repositories on your Hugging Face account. A read token is enough.',
    usedFor: 'Gated downloads, file sizes',
    keyPage: { url: 'https://huggingface.co/settings/tokens', label: 'Create a token on Hugging Face' },
  },
  {
    id: 'civitai',
    envName: 'CIVITAI_API_KEY',
    service: 'Civitai',
    title: 'Civitai API key',
    monogram: 'CV',
    group: 'Model downloads',
    hosts: ['civitai.com', 'www.civitai.com'],
    unlocks: 'some files need it',
    power: 'Downloads files that need a signed-in Civitai account.',
    usedFor: 'Gated downloads, model lookups',
    keyPage: { url: 'https://civitai.com/user/account', label: 'Create a key in Civitai settings' },
  },
];

export const serviceKey = (id: ServiceKeyId): ServiceKey => SERVICE_KEYS.find((key) => key.id === id)!;

export const aiSecretId = (providerType: string): SecretId => `ai.${providerType}`;
const SLOT_SEPARATOR = '.slot.';
/** Workflows still use the original server id. New destinations never reuse its old keychain item. */
export const serverSecretId = (serverId: string, tokenSlot?: string): SecretId =>
  tokenSlot ? `server.${serverId}${SLOT_SEPARATOR}${tokenSlot}` : `server.${serverId}`;
export const variableSecretId = (name: string): SecretId => `var.${name}`;

export function secretKind(id: SecretId): SecretKind {
  if (id.startsWith('ai.')) return 'ai';
  if (id.startsWith('server.')) return 'server';
  if (id.startsWith('var.')) return 'variable';
  return 'service';
}

/** What follows the kind's prefix: the provider type, the server id or the variable's name. */
export function secretSubject(id: SecretId): string {
  if (id.startsWith('ai.')) return id.split('.')[1];
  const subject = id.slice(id.indexOf('.') + 1);
  const slot = id.startsWith('server.') ? subject.lastIndexOf(SLOT_SEPARATOR) : -1;
  return slot < 0 ? subject : subject.slice(0, slot);
}

/**
 * The last four characters, shown so two keys can be told apart (decision 9.5), or none for a value too short
 * to give four away.
 */
export function lastFour(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed.length >= 12 ? trimmed.slice(-4) : undefined;
}
