import { generateText } from 'ai';
import { createLanguageModel, PROVIDER_LABELS } from '@/features/ai-assistant/model';
import { connectionTestErrorMessage, providerCallStatus } from '@/features/ai-assistant/provider-error';
import { useAIAssistantStore, savedProviderKey } from '@/features/ai-assistant/stores/ai-assistant-store';
import { requiresEndpoint, type AIProviderType } from '@/features/ai-assistant/types';
import { endpointBase } from '@/features/ai-assistant/provider-endpoint';
import { isKeyRejected } from '@/features/cloud/services/launch-error';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { KeyCheckError, verifyCivitaiKey, verifyHuggingFaceToken } from '@/services/model-hosts';
import { buildServerUrl, fetchWithAuth } from '@/services/network';
import { getRunPodBalance } from '@/services/runpod';
import {
  lastFour,
  secretKind,
  secretSubject,
  serviceKey,
  serverSecretId,
  type SecretId,
  type ServiceKeyId,
} from '@/services/secrets/catalog';
import { deleteSecret, withSecret, writeSecret } from '@/services/secrets/vault';
import { verifyApiKey } from '@/services/vast';
import { keyEntry, useKeyIndexStore, type CheckOutcome } from '../stores/key-index-store';

/**
 * Saving, testing and removing keys: the only way the UI changes the vault.
 * A value goes in (a draft the user pasted) and only a verdict comes back: the state, the service's answer and
 * the account fact. Nothing here returns a stored value.
 */

/** What a check needs besides the key: an AI key is tested against a model, at an endpoint. */
export interface KeyContext {
  /** Captured on opening the panel. No server object or token is put into React props. */
  serverCurrent?: () => boolean;
  ai?: { modelName?: string; endpointUrl?: string };
}

/** A check's verdict. `untested`: the service couldn't be reached or there was nothing to test against. */
export type CheckResult = CheckOutcome & { detail?: string };

const status = (error: unknown): number | undefined => {
  if (error instanceof KeyCheckError) return error.status;
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') return error.status;
  return providerCallStatus(error);
};

const rejected = (service: string, error: unknown): CheckResult => ({
  state: 'rejected',
  detail: `${service} answered ${status(error) ?? 'no'}: the key was revoked or mistyped.`,
});

const unreached = (service: string): CheckResult => ({ state: 'untested', detail: `Couldn’t reach ${service}.` });

/** Whether an error means the service refused the key itself. */
function refused(error: unknown): boolean {
  if (isKeyRejected(error)) return true;
  const code = status(error);
  return code === 401 || code === 403;
}

async function checkService(id: ServiceKeyId, value: string): Promise<CheckResult> {
  const { service } = serviceKey(id);
  try {
    if (id === 'vast') {
      const { email, balance } = await verifyApiKey(value);
      return { state: 'valid', account: email, credit: balance };
    }
    if (id === 'runpod') return { state: 'valid', credit: await getRunPodBalance(value) };
    if (id === 'hf') {
      const { name, role } = await verifyHuggingFaceToken(value);
      return { state: 'valid', account: [name, role && `${role} access`].filter(Boolean).join(' · ') || undefined };
    }
    const { username } = await verifyCivitaiKey(value);
    return { state: 'valid', account: username };
  } catch (error) {
    return refused(error) ? rejected(service, error) : unreached(service);
  }
}

/** The model call "Test connection" always made, with the draft key or the saved one. */
async function checkAI(type: AIProviderType, value: string, context?: KeyContext['ai']): Promise<CheckResult> {
  const saved = useAIAssistantStore.getState().provider;
  const fromSaved = saved?.type === type ? saved : undefined;
  // A cleared draft must never fall back to the saved model or send a new key to the previous host.
  const target = context ?? fromSaved;
  const modelName = target?.modelName?.trim();
  const endpointUrl = requiresEndpoint(type) ? endpointBase(target?.endpointUrl) : undefined;
  if (requiresEndpoint(type) && !endpointUrl) return { state: 'untested', detail: 'Enter the endpoint URL first.' };
  if (!modelName) return { state: 'untested', detail: 'Choose a model on the AI assistant page to test it.' };
  const label = PROVIDER_LABELS[type] ?? type;
  try {
    // No output cap: a reasoning model would otherwise spend the whole budget on reasoning and fail a valid key.
    await generateText({
      model: createLanguageModel(
        {
          id: 'test',
          type,
          name: label,
          endpointUrl,
          modelName,
          temperature: 0,
        },
        value,
      ),
      prompt: 'Reply with OK.',
    });
    return { state: 'valid' };
  } catch (error) {
    if (refused(error)) return rejected(label, error);
    return {
      state: 'untested',
      detail: status(error)
        ? connectionTestErrorMessage(error)
        : 'Could not reach the model. Check the endpoint and try again.',
    };
  }
}

function tokenOwner(id: SecretId) {
  const server = useServersStore.getState().servers.find((item) => item.id === secretSubject(id));
  return server && serverSecretId(server.id, server.tokenSlot) === id ? server : undefined;
}

/** A saved target may change while its panel is open, or while any of the async calls below are pending. */
export function serverTokenGuard(id: SecretId) {
  const original = tokenOwner(id);
  return () => sameConnection(original, tokenOwner(id));
}

function tokenGuard(id: SecretId, context?: KeyContext) {
  if (secretKind(id) !== 'server') return;
  return context?.serverCurrent ?? serverTokenGuard(id);
}

function assertCurrent(current?: () => boolean) {
  if (current && !current()) throw new Error('The connection changed. Reopen its settings.');
}

async function checkServerToken(id: SecretId, value: string, current = serverTokenGuard(id)): Promise<CheckResult> {
  const server = tokenOwner(id);
  if (!server || !current()) throw new Error('The connection changed. Reopen its settings.');
  try {
    const url = await buildServerUrl(server.useSSL, server.host, server.port, '/system_stats');
    assertCurrent(current);
    const response = await fetchWithAuth(url, value);
    assertCurrent(current);
    const name = tokenOwner(id)?.name ?? server.name;
    if (response.status === 401 || response.status === 403)
      return { state: 'rejected', detail: `${name} answered ${response.status}: the token was refused.` };
    if (!response.ok) return { state: 'untested', detail: `${name} answered ${response.status}.` };
    return { state: 'valid', account: name };
  } catch {
    assertCurrent(current);
    return unreached(server.name);
  }
}

/** Tests a value against its service. Never stores it. */
export function checkKey(id: SecretId, value: string, context?: KeyContext): Promise<CheckResult> {
  const kind = secretKind(id);
  if (kind === 'service') return checkService(id as ServiceKeyId, value.trim());
  if (kind === 'ai') return checkAI(secretSubject(id) as AIProviderType, value.trim(), context?.ai);
  if (kind === 'server') return checkServerToken(id, value.trim(), context?.serverCurrent);
  return Promise.resolve({ state: 'untested', detail: 'The extension that reads it is what checks it.' });
}

/** After a store or a removal: a server's connection carries its token in memory, where its clients read it. */
function applied(id: SecretId, value: string | undefined) {
  if (secretKind(id) !== 'server') return;
  const owner = tokenOwner(id);
  if (owner) void useServersStore.getState().updateServer(owner.id, { token: value });
}

/**
 * Stores a value without testing it (a server variable, the token typed into Add server). It replaces any
 * saved value; the entry starts Untested.
 */
export async function storeKey(
  id: SecretId,
  value: string,
  fields: { name?: string; sendToLaunch?: boolean } = {},
): Promise<void> {
  const previous = keyEntry(id);
  const current = tokenGuard(id);
  assertCurrent(current);
  await writeSecret(id, value, current);
  assertCurrent(current);
  useKeyIndexStore.getState().put(id, {
    name: fields.name ?? previous?.name,
    sendToLaunch: fields.sendToLaunch ?? previous?.sendToLaunch,
    agentHosts: previous?.agentHosts,
    lastFour: lastFour(value),
  });
  applied(id, value.trim());
}

/**
 * The setup flow's Save: tests first, then stores (§5.3). A rejected key is stored only with `force` (Save
 * anyway); one the service couldn't be reached for is stored as Untested. Resolves with the verdict, and
 * `saved` says whether the vault now holds the draft.
 */
export async function saveKey(
  id: SecretId,
  draft: string,
  { force = false, context }: { force?: boolean; context?: KeyContext } = {},
): Promise<CheckResult & { saved: boolean }> {
  if (secretKind(id) === 'ai') {
    const type = secretSubject(id) as AIProviderType;
    if (requiresEndpoint(type)) {
      throw new Error('Save this key with its provider and endpoint.');
    }
  }
  const current = tokenGuard(id, context);
  assertCurrent(current);
  const result = await checkKey(id, draft, current ? { serverCurrent: current } : context);
  assertCurrent(current);
  if (result.state === 'rejected' && !force) return { ...result, saved: false };
  await storeKey(id, draft);
  useKeyIndexStore.getState().record(id, result);
  return { ...result, saved: true };
}

/** "Test again": the saved key against its service, read inside this call. */
export async function testKey(id: SecretId, context?: KeyContext): Promise<CheckResult> {
  const entry = keyEntry(id);
  const current = tokenGuard(id, context);
  assertCurrent(current);
  let targetContext = current ? { serverCurrent: current } : context;
  if (secretKind(id) === 'ai') {
    const type = secretSubject(id) as AIProviderType;
    const saved = useAIAssistantStore.getState().provider;
    const target = context?.ai ?? (saved?.type === type ? saved : undefined);
    // Reading the keychain can yield to another provider save. Pin this test to its original target.
    targetContext = { ai: { endpointUrl: target?.endpointUrl, modelName: target?.modelName } };
    if (savedProviderKey({ type, endpointUrl: target?.endpointUrl }) !== id) {
      return { state: 'untested', detail: 'Add a key for this endpoint first.' };
    }
  }
  const result = await withSecret(id, (value) => {
    assertCurrent(current);
    return checkKey(id, value, targetContext);
  });
  assertCurrent(current);
  if (entry !== keyEntry(id)) return { state: 'untested', detail: 'The saved key changed. Test again.' };
  useKeyIndexStore.getState().record(id, result);
  return result;
}

/** Deletes the keychain item and the index entry. */
export async function removeKey(id: SecretId, context?: KeyContext): Promise<void> {
  const current = tokenGuard(id, context);
  assertCurrent(current);
  await deleteSecret(id);
  assertCurrent(current);
  useKeyIndexStore.getState().remove(id);
  applied(id, undefined);
}
