// How many stars the repository has, asked for once when the site is built. Without an answer it is 0, and the link is the icon alone.
import { RECORD } from './stars';
declare const process: { env: Record<string, string | undefined> };

const ask = () =>
  fetch(RECORD, { signal: AbortSignal.timeout(6000) })
    .then((r) => (r.ok ? r.json() : null))
    .then((r: { stargazers_count?: number } | null) => r?.stargazers_count ?? 0)
    .catch(() => 0);

// The workflow brings the number with it (deploy-docs.yml), because GitHub often refuses its machines when they ask on their own.
export const count = Number(process.env.STARS) || (await ask());
