import { PROVIDER_LABELS } from '@/features/ai-assistant/model';
import type { AIProviderType } from '@/features/ai-assistant/types';
import { secretKind, secretSubject, serviceKey, type SecretId, type ServiceKeyId } from '@/services/secrets/catalog';

/** Everything a row, a door and the key sheet say about one key, by its id. */
export interface KeyInfo {
  /** The provider's own term: "Vast.ai API key", "Hugging Face token", "Authorization token". */
  title: string;
  /** Who it is for: "Vast.ai", "Anthropic", a server's name. */
  service: string;
  /** Mono caps for the tile; a server's token shows the Server glyph instead. */
  monogram?: string;
  /** The page section, first in the sheet's meta. */
  group: string;
  /** What adding it unlocks, on a missing row. */
  missing: string;
  /** What the key can do, in the setup flow. */
  power: string;
  usedFor: string;
  /** How the agent uses it. */
  agent: string;
  keyPage?: { url: string; label: string };
  /** The short name in a toast and a card: "RunPod key". */
  short: string;
  /** "key" or "token", for "Replace key" and "Remove token". */
  noun: 'key' | 'token';
  /** The remove confirm's consequence: what stops working, and what keeps going (or billing). */
  removal: string;
}

const monogramOf = (name: string) =>
  name
    .replace(/[^A-Za-z]/g, '')
    .slice(0, 2)
    .toUpperCase();

export function describeKey(id: SecretId, { serverName }: { serverName?: string } = {}): KeyInfo {
  const kind = secretKind(id);
  if (kind === 'service') {
    const key = serviceKey(id as ServiceKeyId);
    return {
      title: key.title,
      service: key.service,
      monogram: key.monogram,
      group: key.group,
      missing: key.unlocks,
      power: key.power,
      usedFor: key.usedFor,
      agent: `Through the app · ${key.hosts.filter((host) => !host.startsWith('*.')).join(', ')}`,
      keyPage: key.keyPage,
      short: `${key.service} ${key.id === 'hf' ? 'token' : 'key'}`,
      noun: key.id === 'hf' ? 'token' : 'key',
      removal:
        key.group === 'Agent accounts'
          ? `Agent loses access to your ${key.service} account. Any running servers keep billing until you stop them in the ${key.service} console.`
          : `Gated ${key.service} downloads stop working. Files already downloaded stay on your servers.`,
    };
  }
  if (kind === 'ai') {
    const label = PROVIDER_LABELS[secretSubject(id) as AIProviderType] ?? secretSubject(id);
    return {
      title: `${label} API key`,
      service: label,
      monogram: monogramOf(label),
      group: 'AI provider',
      missing: 'connects Agent to a model',
      power: `Lets the assistant call ${label} models, billed to your ${label} account.`,
      usedFor: 'The AI assistant',
      agent: 'Only the app uses it for model requests.',
      short: `${label} key`,
      noun: 'key',
      removal: `The assistant can’t use ${label} until you add a key again. Conversations stay on this device.`,
    };
  }
  const name = serverName ?? 'This server';
  return {
    title: 'Authorization token',
    service: name,
    group: 'Server tokens',
    missing: 'only servers behind a password need one',
    power: `Sent as a Bearer token to ${name}, for a server behind a login or proxy.`,
    usedFor: `Connecting to ${name}`,
    agent: 'Only the app uses it for ComfyUI requests.',
    short: `${name} token`,
    noun: 'token',
    removal: `${name} refuses Comfy Portal if it needs a token. The connection itself stays.`,
  };
}
