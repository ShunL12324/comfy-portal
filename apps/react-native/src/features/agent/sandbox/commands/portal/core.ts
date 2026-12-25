import { z } from 'zod';

/**
 * The `portal` command's plumbing: subcommand routing, flag parsing, help,
 * forgiving ids and JSON output. Each noun file only declares its
 * subcommands.
 */

/** Exit codes: 1 failed, 2 usage, 3 not found or ambiguous, 4 invalid input, 5 not possible now. */
export class PortalError extends Error {
  constructor(
    readonly code: 1 | 2 | 3 | 4 | 5,
    message: string,
  ) {
    super(message);
  }
}

export interface Input {
  /** Positional arguments, including any captured by `<placeholder>` path segments. */
  positional: string[];
  flags: Record<string, string | true>;
  /** Everything after `--`. */
  rest: string[];
  /** stdin as UTF-8 text. */
  stdin: () => string;
  /** stdin parsed as JSON; exit 4 when it isn't. */
  json: () => unknown;
  signal?: AbortSignal;
}

export interface Subcommand {
  /** Words that select it; `<name>` segments capture a positional (e.g. comfy <server> GET). */
  path: string[];
  /** Usage after the path, e.g. `<env> <url> [--folder F]`. */
  usage: string;
  summary: string;
  /** Flags that take a value. */
  values?: string[];
  /** Flags that don't. */
  booleans?: string[];
  /** Positional count bounds, enforced before running. */
  min?: number;
  max?: number;
  run: (input: Input) => Promise<unknown>;
}

/** A result with its own `--text` rendering; plain values get a generic one. */
export class Rendered {
  constructor(
    readonly json: unknown,
    readonly text: string,
  ) {}
}

// ── ids ──────────────────────────────────────────────────────────────────

/**
 * Resolve an id, an exact name, or a unique case-insensitive name prefix.
 * Ambiguity is an error that lists the candidates, never a guess.
 */
export function pick<T>(
  items: readonly T[],
  query: string,
  noun: string,
  id: (item: T) => string,
  name: (item: T) => string,
): T {
  const byId = items.find((item) => id(item) === query);
  if (byId) return byId;
  const lower = query.toLocaleLowerCase();
  const exact = items.filter((item) => name(item).toLocaleLowerCase() === lower);
  if (exact.length === 1) return exact[0];
  const prefixed = exact.length ? exact : items.filter((item) => name(item).toLocaleLowerCase().startsWith(lower));
  if (prefixed.length === 1) return prefixed[0];
  if (!prefixed.length) throw new PortalError(3, `no ${noun} matches "${query}"`);
  throw new PortalError(
    3,
    `"${query}" matches ${prefixed.length} ${noun}s: ${prefixed.map((item) => `${name(item)} (${id(item)})`).join(', ')}`,
  );
}

// ── output ───────────────────────────────────────────────────────────────

function scalar(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return Array.isArray(value) ? `[${value.length}]` : '{…}';
  return String(value);
}

/** `--text` for results without their own rendering: a column table for lists, key: value otherwise. */
export function textOf(value: unknown): string {
  if (value instanceof Rendered) return value.text;
  if (Array.isArray(value)) {
    if (!value.length) return '(none)\n';
    if (value.every((row) => row && typeof row === 'object' && !Array.isArray(row))) {
      const keys = [...new Set(value.flatMap((row) => Object.keys(row as object)))].filter((key) =>
        value.some((row) => {
          const cell = (row as Record<string, unknown>)[key];
          return cell === null || typeof cell !== 'object';
        }),
      );
      const rows = value.map((row) => keys.map((key) => scalar((row as Record<string, unknown>)[key])));
      const widths = keys.map((key, i) => Math.max(key.length, ...rows.map((row) => row[i].length)));
      const line = (cells: string[]) =>
        cells
          .map((cell, i) => cell.padEnd(widths[i]))
          .join('  ')
          .trimEnd();
      return [line(keys), ...rows.map(line)].join('\n') + '\n';
    }
    return value.map(scalar).join('\n') + '\n';
  }
  if (value && typeof value === 'object')
    return (
      Object.entries(value)
        .map(
          ([key, cell]) => `${key}: ${typeof cell === 'object' && cell !== null ? JSON.stringify(cell) : scalar(cell)}`,
        )
        .join('\n') + '\n'
    );
  return `${scalar(value)}\n`;
}

// ── parsing and routing ──────────────────────────────────────────────────

const decoder = new TextDecoder();
function utf8FromLatin1(stdin: unknown): string {
  const text = String(stdin ?? '');
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i) & 0xff;
  return decoder.decode(bytes);
}

function matchPath(spec: Subcommand, words: string[]): string[] | undefined {
  if (words.length < spec.path.length) return undefined;
  const captured: string[] = [];
  for (let i = 0; i < spec.path.length; i++) {
    const segment = spec.path[i];
    if (segment.startsWith('<')) {
      if (words[i].startsWith('-')) return undefined;
      captured.push(words[i]);
    } else if (segment !== words[i]) return undefined;
  }
  return captured;
}

function usageLine(spec: Subcommand) {
  return `portal ${[...spec.path, spec.usage].filter(Boolean).join(' ')}`;
}

/** Help for the subcommands under a prefix of words ("portal env model --help"). */
export function helpFor(specs: readonly Subcommand[], words: string[]): string {
  const matching = specs.filter((spec) =>
    words.every((word, i) => spec.path[i] === word || (spec.path[i]?.startsWith('<') ?? false)),
  );
  const shown = matching.length ? matching : specs;
  const lines = shown.map((spec) => [usageLine(spec), spec.summary] as const);
  const width = Math.min(64, Math.max(...lines.map(([line]) => line.length)));
  const body = lines
    .map(([line, summary]) =>
      line.length > width ? `${line}\n${''.padEnd(width)}  ${summary}` : `${line.padEnd(width)}  ${summary}`,
    )
    .join('\n');
  return `${body}\n\nOutput is JSON (pipe it to jq); add --text for a readable table.\nExit codes: 0 ok, 1 failed, 2 usage, 3 not found or ambiguous, 4 invalid input, 5 not possible now.\n`;
}

export interface CommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

function failure(error: unknown): CommandResult {
  if (error instanceof PortalError) return { stdout: '', stderr: `portal: ${error.message}\n`, exitCode: error.code };
  if (error instanceof z.ZodError) {
    const issue = error.issues[0];
    const where = issue?.path.length ? `${issue.path.join(' › ')}: ` : '';
    return { stdout: '', stderr: `portal: ${where}${issue?.message ?? 'invalid input'}\n`, exitCode: 4 };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { stdout: '', stderr: `portal: ${message}\n`, exitCode: 1 };
}

export async function route(
  specs: readonly Subcommand[],
  args: string[],
  context: { stdin: unknown; signal?: AbortSignal },
): Promise<CommandResult> {
  const dashdash = args.indexOf('--');
  const head = dashdash >= 0 ? args.slice(0, dashdash) : args;
  const rest = dashdash >= 0 ? args.slice(dashdash + 1) : [];
  const words = head.filter((arg) => !arg.startsWith('-') || arg === '-');

  if (!head.length || head[0] === 'help' || head[0] === '--help' || head[0] === '-h')
    return { stdout: helpFor(specs, head[0] === 'help' ? words.slice(1) : []), stderr: '', exitCode: 0 };

  let best: { spec: Subcommand; captured: string[] } | undefined;
  for (const spec of specs) {
    const captured = matchPath(spec, words);
    if (captured && (!best || spec.path.length > best.spec.path.length)) best = { spec, captured };
  }
  if (head.includes('--help') || head.includes('-h'))
    return { stdout: helpFor(specs, best ? best.spec.path : words), stderr: '', exitCode: 0 };
  if (!best) {
    const known = specs.some((spec) => spec.path[0] === words[0]);
    return {
      stdout: '',
      stderr: `portal: ${known ? `unknown ${words[0]} subcommand: ${words.slice(1).join(' ') || '(none)'}` : `unknown command: ${words[0] ?? head[0]}`}\n${helpFor(specs, known ? [words[0]] : [])}`,
      exitCode: 2,
    };
  }
  const { spec, captured } = best;

  // Flags and positionals after the matched path.
  const flags: Record<string, string | true> = {};
  const positional = [...captured];
  let skipped = 0;
  const tokens = head.slice();
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token.startsWith('--') || token === '--') {
      // The path's own words come first among non-flags; the rest are positionals.
      if (skipped < spec.path.length) skipped++;
      else positional.push(token);
      continue;
    }
    const [name, attached] = token.slice(2).split(/=(.*)/s, 2) as [string, string | undefined];
    if (name === 'text') {
      flags.text = true;
      continue;
    }
    if (spec.values?.includes(name)) {
      const value = attached ?? tokens[++i];
      if (value === undefined) return failure(new PortalError(2, `--${name} needs a value`));
      flags[name] = value;
    } else if (spec.booleans?.includes(name)) flags[name] = true;
    else return failure(new PortalError(2, `unknown flag --${name} for "${usageLine(spec)}"`));
  }
  const free = positional.length - captured.length;
  if ((spec.min !== undefined && free < spec.min) || (spec.max !== undefined && free > spec.max))
    return failure(new PortalError(2, `usage: ${usageLine(spec)}`));

  const stdinText = () => utf8FromLatin1(context.stdin);
  const input: Input = {
    positional,
    flags,
    rest,
    stdin: stdinText,
    json: () => {
      const text = stdinText().trim();
      if (!text) throw new PortalError(4, 'expected JSON on stdin');
      try {
        return JSON.parse(text);
      } catch {
        throw new PortalError(4, 'stdin is not valid JSON');
      }
    },
    signal: context.signal,
  };
  try {
    const value = await spec.run(input);
    const json = value instanceof Rendered ? value.json : value;
    return {
      stdout: flags.text ? textOf(value) : `${JSON.stringify(json ?? null, null, 2)}\n`,
      stderr: '',
      exitCode: 0,
    };
  } catch (error) {
    return failure(error);
  }
}

/** A flag as a positive number, or exit 2. */
export function numberFlag(flags: Input['flags'], name: string): number | undefined {
  const value = flags[name];
  if (value === undefined) return undefined;
  const parsed = Number(value);
  if (value === true || !Number.isFinite(parsed) || parsed < 0) throw new PortalError(2, `--${name} needs a number`);
  return parsed;
}

export function stringFlag(flags: Input['flags'], name: string): string | undefined {
  const value = flags[name];
  return typeof value === 'string' ? value : undefined;
}
