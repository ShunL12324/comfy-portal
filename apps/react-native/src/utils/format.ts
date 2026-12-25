/**
 * How every value reads on screen: sizes, transfers, counts, days and times, durations, money, ids,
 * URLs and model paths. One module, so a size or a date looks the same in every sheet and row.
 */

const KB = 1024;
const MB = 1024 ** 2;
const GB = 1024 ** 3;
const TB = 1024 ** 4;

/** One decimal below 100, none from 100; a trailing `.0` is dropped (`24 GB`, not `24.0 GB`). */
function scaled(amount: number): string {
  if (amount >= 99.95) return String(Math.round(amount));
  const fixed = amount.toFixed(1);
  return fixed.endsWith('.0') ? fixed.slice(0, -2) : fixed;
}

/** The unit a byte count reads in: KB under 1 MB, MB to 1 GB, then GB and TB. */
function byteUnit(bytes: number): { unit: string; divisor: number; whole: boolean } {
  if (bytes >= TB) return { unit: 'TB', divisor: TB, whole: false };
  // A count that rounds to 1024 MB already reads as 1 GB.
  if (bytes >= GB - MB / 2) return { unit: 'GB', divisor: GB, whole: false };
  if (bytes >= MB - KB / 2) return { unit: 'MB', divisor: MB, whole: true };
  return { unit: 'KB', divisor: KB, whole: true };
}

function amountIn(bytes: number, unit: ReturnType<typeof byteUnit>): string {
  const amount = bytes / unit.divisor;
  return unit.whole ? String(Math.round(amount)) : scaled(amount);
}

/**
 * Base 1024: `64 KB`, `228 MB`, `11.9 GB`, `412 GB`. Zero is `0 MB`; an unknown size is `Unknown`, with
 * the reason when one is given (`Unknown · not reported`).
 */
export function formatBytes(bytes?: number | null, { unknown }: { unknown?: string } = {}): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return unknown ? `Unknown · ${unknown}` : 'Unknown';
  if (bytes === 0) return '0 MB';
  const unit = byteUnit(bytes);
  // Anything under a kilobyte still reads as a size, never `0 KB`.
  const amount = unit.unit === 'KB' ? String(Math.max(1, Math.round(bytes / KB))) : amountIn(bytes, unit);
  return `${amount} ${unit.unit}`;
}

/** Done of total, the unit written once and chosen by the total: `4.2 / 11.9 GB`. */
export function formatTransfer(done: number, total: number): string {
  if (!(total > 0)) return formatBytes(done);
  const unit = byteUnit(total);
  return `${amountIn(Math.max(0, Math.min(done, total)), unit)} / ${amountIn(total, unit)} ${unit.unit}`;
}

/** `58 MB/s`. */
export function formatSpeed(bytesPerSecond: number): string {
  return `${formatBytes(Math.max(0, bytesPerSecond))}/s`;
}

/** A number and its noun, pluralised, thousands grouped: `1 node`, `14 nodes`, `1,204 files`. */
export function formatCount(count: number, noun: string, plural = `${noun}s`): string {
  return `${count.toLocaleString('en-US')} ${count === 1 ? noun : plural}`;
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** `today`, `yesterday` or another day relative to `now`, or null when it is neither. */
function dayWord(date: Date, now: Date): 'today' | 'yesterday' | null {
  const day = startOfDay(date);
  if (day === startOfDay(now)) return 'today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  return day === startOfDay(yesterday) ? 'yesterday' : null;
}

function calendarDay(date: Date, now: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() !== now.getFullYear() ? { year: 'numeric' as const } : {}),
  });
}

/** A day in a list: `today`, `yesterday`, `Oct 3`, or `Oct 3, 2025` in another year. */
export function formatDay(date: Date, now = new Date()): string {
  return dayWord(date, now) ?? calendarDay(date, now);
}

/**
 * A date in prose, always with its year: `Aug 23, 2026` (never `2026-08-23`). A bare ISO day reads as that
 * local day, not midnight UTC. Anything unparseable is returned as given.
 */
export function formatProseDate(input: Date | string): string {
  const date =
    typeof input === 'string' ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(input) ? `${input}T00:00:00` : input) : input;
  if (isNaN(date.getTime())) return String(input);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Whether the device shows a 12-hour clock. Falls back to 24 hours where Intl can't say. */
function deviceUses12Hours(): boolean {
  try {
    return !!new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12;
  } catch {
    return false;
  }
}

/** A time of day, on the device's 12- or 24-hour clock: `14:32` or `2:32 PM`. */
export function formatClock(date: Date, { hour12 = deviceUses12Hours() }: { hour12?: boolean } = {}): string {
  const minutes = String(date.getMinutes()).padStart(2, '0');
  if (!hour12) return `${String(date.getHours()).padStart(2, '0')}:${minutes}`;
  const hours = date.getHours() % 12 || 12;
  return `${hours}:${minutes} ${date.getHours() < 12 ? 'AM' : 'PM'}`;
}

/** A moment in a details sheet: `Today 14:32`, `Yesterday 9:05`, `Oct 3, 14:32`, `Oct 3, 2025, 14:32`. */
export function formatDateTime(date: Date, now = new Date(), options: { hour12?: boolean } = {}): string {
  const word = dayWord(date, now);
  const clock = formatClock(date, options);
  if (word) return `${word === 'today' ? 'Today' : 'Yesterday'} ${clock}`;
  return `${calendarDay(date, now)}, ${clock}`;
}

/** A live elapsed clock: `0:07`, `2:35`, `1:02:03`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/** A long span in hours and minutes: `12 min`, `3 h 12 min`, `3 h`. */
export function formatSpan(ms: number): string {
  const totalMinutes = Math.max(0, Math.floor(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (!hours) return `${minutes} min`;
  return minutes ? `${hours} h ${minutes} min` : `${hours} h`;
}

/** How long something took: `0.4 s`, `6.4 s`, `41 s`, `2:05`, and from an hour `1 h 2 min`. */
export function formatDuration(ms: number): string {
  if (ms < 100) return '<0.1 s';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 60_000) return `${Math.round(ms / 1000)} s`;
  if (ms < 3_600_000) return formatElapsed(ms);
  return formatSpan(ms);
}

/** How long a rented instance has run, from its start in Unix seconds. */
export function formatUptime(startedAtSeconds: number, nowMs = Date.now()): string {
  return formatSpan(nowMs - startedAtSeconds * 1000);
}

/** Dollars to the cent: `$0.42`, `<$0.01`, `$0.00`. */
export function formatUsd(amount: number): string {
  return amount === 0 ? '$0.00' : amount < 0.01 ? '<$0.01' : `$${amount.toFixed(2)}`;
}

/** A prompt id or hash, cut to its first characters: `3f9c2e1a`. Copy hands over the full value. */
export function shortId(id: string, length = 8): string {
  return id.length > length ? id.slice(0, length) : id;
}

/** A node id as the app writes it: `#12`, `#12:3` inside a subgraph. */
export function formatNodeId(id: string): string {
  return `#${id}`;
}

export interface DisplayUrl {
  /** Without scheme or `www.`. */
  host: string;
  /** The path, without query or fragment; empty at the root. */
  path: string;
  /** The form a value shows: `owner/repo` on GitHub and Hugging Face, otherwise host and path. */
  short: string;
}

const REPO_HOSTS = new Set(['github.com', 'huggingface.co']);

/**
 * A URL as a value: no scheme, `www.`, query string or fragment. A GitHub or Hugging Face page reads as
 * `owner/repo`, since the host is already said beside it. Anything that isn't a URL is returned as is.
 */
export function displayUrl(input: string): DisplayUrl {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return { host: input, path: '', short: input };
  }
  const host = url.hostname.replace(/^www\./, '');
  let path = url.pathname.replace(/\/+$/, '');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Leave a malformed escape as it was.
  }
  const segments = path.split('/').filter(Boolean);
  const short =
    REPO_HOSTS.has(host) && segments.length >= 2
      ? `${segments[0]}/${segments[1].replace(/\.git$/, '')}`
      : `${host}${path}`;
  return { host, path, short };
}

/**
 * A model file name split into its subfolder and its base: `SDXL/juggernautXL_v9.safetensors` →
 * `SDXL/` and `juggernautXL_v9.safetensors`. URL escapes are decoded; Windows separators count.
 */
export function splitModelPath(name: string): { folder: string; base: string } {
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // Not URL-encoded after all.
  }
  const cut = Math.max(decoded.lastIndexOf('/'), decoded.lastIndexOf('\\'));
  return cut < 0 ? { folder: '', base: decoded } : { folder: decoded.slice(0, cut + 1), base: decoded.slice(cut + 1) };
}
