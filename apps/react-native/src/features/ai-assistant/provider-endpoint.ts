import { aiSecretId, type SecretId } from '@/services/secrets/catalog';
import { requiresEndpoint, type AIProvider } from './types';

export type ProviderTarget = Pick<AIProvider, 'type' | 'endpointUrl'>;
export type EndpointKeys = Record<string, SecretId>;
type Configuration = { provider: ProviderTarget | null; endpointKeys: EndpointKeys };

/** A base URL has no embedded credentials, query or fragment. Paths distinguish tenants on the same host. */
export function endpointBase(raw?: string): string | undefined {
  const text = raw?.trim();
  if (!text || !/^https?:\/\//i.test(text) || /[\s\\?#]/.test(text)) return;
  try {
    const url = new URL(text);
    if (!url.hostname || url.username || url.password) return;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return;
  }
}

export function endpointIdentity(target?: ProviderTarget | null): string | undefined {
  if (!target || !requiresEndpoint(target.type)) return;
  const base = endpointBase(target.endpointUrl);
  return base ? JSON.stringify([target.type, base]) : undefined;
}

/**
 * Old versions had a single key per type. Only the saved endpoint can claim that legacy slot.
 * An unbound historical key stays in the keychain until its owner is known.
 */
export function providerKey(target: ProviderTarget, { provider, endpointKeys }: Configuration): SecretId | undefined {
  const legacy = aiSecretId(target.type);
  if (!requiresEndpoint(target.type)) return legacy;
  const identity = endpointIdentity(target);
  if (!identity) return;
  const bound = endpointKeys[identity];
  if (bound) return bound === legacy || bound.startsWith(legacy + '.') ? bound : undefined;
  if (identity === endpointIdentity(provider) && !Object.values(endpointKeys).includes(legacy)) return legacy;
}

/** Publish the endpoint bindings and selected provider together. Store keychain ids only. */
export function bindProvider(target: ProviderTarget, configuration: Configuration, id?: SecretId): EndpointKeys {
  const keys = { ...configuration.endpointKeys };
  const previous = endpointIdentity(configuration.provider);
  const priorKey = configuration.provider && providerKey(configuration.provider, configuration);
  if (previous && priorKey) keys[previous] = priorKey;
  const next = endpointIdentity(target);
  if (next && id) keys[next] = id;
  return keys;
}
