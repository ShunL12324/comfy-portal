/** GitHub's public record of the repository. It is asked for when the site is built (count.ts) and again in the browser (scripts/stars.ts). */
export const RECORD = 'https://api.github.com/repos/ShunL12324/comfy-portal';
/** 95, 1.2k, 12.3k: as GitHub writes it. */
export const short = (n: number) => (n < 1000 ? `${n}` : `${(n / 1000).toFixed(n < 99950 ? 1 : 0).replace('.0', '')}k`);
