import { fetchWithRateLimitRetry, httpErrorMessage } from './provider-http';

const REJECTED_KEY = 'RunPod rejected the request — check the API key.';
const AUTH_ERROR = /unauthori[sz]ed|unauthenticated|not authenticated|authentication|api key|forbidden/i;

export class RunPodError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'RunPodError';
  }
}

/** The only provider query used by the app's RunPod key check. */
export async function getRunPodBalance(apiKey: string): Promise<number | undefined> {
  if (!apiKey.trim()) throw new Error('Add your RunPod API key in Keys & tokens.');
  const response = await fetchWithRateLimitRetry(() =>
    fetch('https://api.runpod.io/graphql', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'query { myself { clientBalance } }' }),
      signal: AbortSignal.timeout(30_000),
    }),
  );
  if (response.status === 401 || response.status === 403) throw new RunPodError(REJECTED_KEY, response.status);
  if (!response.ok) throw new RunPodError(httpErrorMessage('RunPod', response.status), response.status);
  const result = await response.json();
  // GraphQL can report authentication failures inside a successful HTTP response.
  if (result.errors?.some((error: { message?: string }) => AUTH_ERROR.test(error.message ?? ''))) {
    throw new RunPodError(REJECTED_KEY, 401);
  }
  if (result.errors?.length || !result.data?.myself)
    throw new RunPodError('Could not read the RunPod account.', response.status);
  const amount = result.data.myself.clientBalance;
  return typeof amount === 'number' && Number.isFinite(amount) ? amount : undefined;
}
