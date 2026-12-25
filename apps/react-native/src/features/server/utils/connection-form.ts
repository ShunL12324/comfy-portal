import type { Server } from '@/features/server/types';
import { validateHost, validatePort } from '@/services/network';

export const MAX_SERVER_NAME = 30;
export const emptyConnection = { name: '', host: '' };
export type ConnectionDraft = typeof emptyConnection;
type Address = Pick<Server, 'host' | 'port' | 'useSSL'>;

export function displayAddress({ host, port, useSSL }: Address) {
  const prefix = useSSL === 'Always' ? 'https://' : useSSL === 'Never' ? 'http://' : '';
  return prefix + host + ':' + port;
}

function suggestedName(host: string) {
  if (!host || host.startsWith('[') || /^\d+(?:\.\d+){3}$/.test(host)) return host;
  const first = host.split('.')[0];
  return (first.charAt(0).toUpperCase() + first.slice(1)).slice(0, MAX_SERVER_NAME);
}

/** An authority only. Do not silently send credentials to the root of a pasted path
 * or include URL userinfo/query strings in saved data, errors or the name. */
export function validateConnection(draft: ConnectionDraft) {
  const text = draft.host.trim().replace(/\/+$/, '');
  const match = /^(?:(https?):\/\/)?(\[[a-f\d:]+\]|[^:/?#@]+)(?::([^:/?#@]*))?$/i.exec(text);
  const scheme = match?.[1]?.toLowerCase();
  const host = match?.[2] ?? '';
  const port = match?.[3] ?? (scheme === 'https' ? '443' : scheme === 'http' ? '80' : '8188');
  let hostError = !draft.host.trim() ? 'Host is required' : !match ? 'Invalid host or IP address' : validateHost(host);
  // Preserve brackets so HTTP and WebSocket clients can append the port unambiguously.
  if (host.startsWith('[') && host.includes(':')) {
    try {
      if (new URL('http://' + host).hostname.startsWith('[')) hostError = '';
    } catch {
      /* not a valid IPv6 literal */
    }
  }
  const name = draft.name.trim() || suggestedName(host);
  const errors = {
    name: draft.name.trim().length > MAX_SERVER_NAME ? 'Use 30 characters or fewer' : '',
    host: hostError || validatePort(port),
  };
  // A pasted HTTPS endpoint must remain HTTPS even after an offline save.
  // HTTP and bare hosts retain the existing HTTPS-first/pinning policy.
  const useSSL: Server['useSSL'] = scheme === 'https' ? 'Always' : 'Auto';
  const connection: (Address & { name: string }) | undefined =
    errors.name || errors.host ? undefined : { name, host, port: Number(port), useSSL };
  return { errors, connection };
}

export function legacyConnectionNotice(cloud: Server['cloud']): string | undefined {
  if (!cloud) return;
  const provider = cloud.provider === 'runpod' ? 'RunPod' : 'Vast.ai';
  return `If this instance is running, billing continues after removal. Manage instance #${cloud.instanceId} at ${provider}.`;
}
