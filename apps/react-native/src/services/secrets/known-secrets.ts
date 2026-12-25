import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { scrubSentryData } from '@/utils/sentry-scrub';
import { MIN_SECRET_LENGTH } from '@/utils/secret-scrub';
import { SERVICE_KEYS as SERVICES, secretKind } from './catalog';
import { peekSecret, secretEntries, vaultVersion } from './vault';

/**
 * Every secret value the app holds right now, with the name it goes by and
 * the hosts it may be sent to on the agent's behalf.
 *
 * The agent's shell sees `placeholder(name)` instead of a value; its network
 * puts the value back only on a request to one of `hosts` (sandbox/secure-fetch.ts).
 * Values come from the vault on every call, so a key changed in Settings applies at once.
 */
export interface KnownSecret {
  name: string;
  value: string;
  /** Where the agent's requests may carry the value. Empty: nowhere, the placeholder is never swapped. */
  hosts: readonly string[];
  /** In the agent's environment under `name` (as a placeholder). The AI key and server tokens never are. */
  inAgentEnv: boolean;
}

/** The services the agent can call with the user's keys (decision 9.3), and their API hosts. */
export const SERVICE_KEYS = SERVICES.map(({ id, envName, service, hosts }) => ({
  id,
  name: envName,
  label: service,
  hosts,
}));

/** What the agent sees in place of a value: plain URL- and base64-safe characters, ending where the name does. */
export const placeholder = (name: string) => `cp-secret-${name}-sealed`;

/** Whether `host` is on a secret's list; `*.example.com` covers subdomains, not the bare host. */
export function hostAllowed(host: string, hosts: readonly string[]): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  return hosts.some((rule) => (rule.startsWith('*.') ? name.endsWith(rule.slice(1)) : name === rule));
}

/** The built-in service whose key a request to `url` would need, when that key isn't saved. */
export function unsetServiceKeyFor(url: string): (typeof SERVICE_KEYS)[number] | undefined {
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    return undefined;
  }
  const key = SERVICE_KEYS.find((item) => hostAllowed(host, item.hosts));
  return key && !peekSecret(key.id) ? key : undefined;
}

export function knownSecrets(): KnownSecret[] {
  const entries = useKeyIndexStore.getState().entries;
  const secrets: KnownSecret[] = [
    ...SERVICE_KEYS.map(({ id, name, hosts }) => ({
      name,
      value: peekSecret(id) ?? '',
      hosts: entries[id]?.agentHosts ?? hosts,
      inAgentEnv: true,
    })),
    // Keep scrubbing old container variables, without injecting them into the shell or sending them to any host.
    ...Object.values(entries).flatMap((entry) =>
      entry?.kind === 'variable' && entry.name
        ? [{ name: entry.name, value: peekSecret(entry.id) ?? '', hosts: [], inAgentEnv: false }]
        : [],
    ),
    // The AI keys and server tokens are never in the shell; they are only scrubbed from what it prints.
    ...secretEntries()
      .filter(([id]) => secretKind(id) === 'ai' || secretKind(id) === 'server')
      .map(([id, value]) => ({
        name: secretKind(id) === 'ai' ? 'AI_API_KEY' : 'SERVER_TOKEN',
        value,
        hosts: [],
        inAgentEnv: false,
      })),
    // A connection's token in memory before the vault holds it (an unmigrated or failed write).
    ...useServersStore
      .getState()
      .servers.map((server) => ({ name: 'SERVER_TOKEN', value: server.token ?? '', hosts: [], inAgentEnv: false })),
  ];
  return secrets
    .map((secret) => ({ ...secret, value: secret.value?.trim() ?? '' }))
    .filter((secret) => secret.value.length > 0);
}

let valuesCache: { sources: readonly unknown[]; values: string[] } | null = null;

/**
 * Values long enough to look for in text (see MIN_SECRET_LENGTH). Sentry asks for them on every event,
 * breadcrumb and log line, so they are worked out again only when the vault, the index or the servers changed.
 */
export function knownSecretValues(): string[] {
  const sources = [vaultVersion(), useKeyIndexStore.getState().entries, useServersStore.getState().servers];
  if (valuesCache && sources.every((source, index) => source === valuesCache!.sources[index]))
    return valuesCache.values;
  const values = [...new Set(knownSecrets().map((secret) => secret.value))].filter(
    (value) => value.length >= MIN_SECRET_LENGTH,
  );
  valuesCache = { sources, values };
  return values;
}

/** Sentry's hooks: everything it sends is scrubbed of credentials and of every stored value. */
export const scrubWithKnownSecrets = <T>(data: T): T | null => scrubSentryData(data, knownSecretValues());
