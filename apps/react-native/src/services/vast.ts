import { fetchWithRateLimitRetry, httpErrorMessage } from './provider-http';

export class VastError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'VastError';
  }
}

/** Account lookup for Keys & tokens. No machine or billing operations. */
export async function verifyApiKey(apiKey: string): Promise<{ email?: string; balance?: number }> {
  if (!apiKey.trim()) throw new Error('Add your Vast.ai API key in Keys & tokens.');
  const response = await fetchWithRateLimitRetry(() =>
    fetch('https://console.vast.ai/api/v0/users/current/', {
      method: 'GET',
      signal: AbortSignal.timeout(30_000),
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
    }),
  );
  if (!response.ok) {
    // Vast can also return 404 for an unauthenticated account lookup.
    const rejected = response.status === 401 || response.status === 403 || response.status === 404;
    throw new VastError(
      rejected ? 'Vast.ai rejected the request — check the API key' : httpErrorMessage('Vast.ai', response.status),
      response.status,
    );
  }
  const data = await response.json();
  return { email: data?.email, balance: data?.credit };
}
