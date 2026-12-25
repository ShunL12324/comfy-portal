import type { Server } from '@/features/server/types';
import { buildServerUrl, fetchWithAuth } from '@/services/network';
import { PortalError, stringFlag, type Subcommand } from './core';
import { findServer } from './server';

/**
 * A ComfyUI request through the app's own client settings: the server's SSL
 * mode, token and address, exactly as the run page reaches it.
 */
export async function comfyRequest(server: Server, method: string, path: string, body?: string, signal?: AbortSignal) {
  if (!path.startsWith('/')) path = `/${path}`;
  const url = await buildServerUrl(server.useSSL, server.host, server.port, path);
  const response = await fetchWithAuth(url, server.token, {
    method,
    signal,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body,
  });
  const text = await response.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // Not JSON: hand the text back as it is.
  }
  if (!response.ok)
    throw new PortalError(
      1,
      `${server.name} answered HTTP ${response.status} for ${method} ${path}: ${text.slice(0, 500)}`,
    );
  return data;
}

export const comfyCommands: Subcommand[] = [
  {
    path: ['comfy', '<server>', 'GET'],
    usage: '<path>',
    summary: 'any ComfyUI GET (e.g. /system_stats, /history/<id>, /object_info/KSampler)',
    min: 1,
    max: 1,
    run: async ({ positional, signal }) =>
      comfyRequest(findServer(positional[0]), 'GET', positional[1], undefined, signal),
  },
  {
    path: ['comfy', '<server>', 'POST'],
    usage: '<path> [< body.json]',
    summary: 'any ComfyUI POST (e.g. /interrupt, /queue); body from stdin',
    min: 1,
    max: 1,
    run: async ({ positional, stdin, signal }) => {
      const body = stdin().trim();
      return comfyRequest(findServer(positional[0]), 'POST', positional[1], body || undefined, signal);
    },
  },
  {
    path: ['comfy', '<server>', 'nodes'],
    usage: '[--filter TEXT] [--full]',
    summary: 'installed node types (with their inputs under --full)',
    values: ['filter'],
    booleans: ['full'],
    max: 0,
    run: async ({ positional, flags, signal }) => {
      const info = (await comfyRequest(findServer(positional[0]), 'GET', '/object_info', undefined, signal)) as Record<
        string,
        { display_name?: string; category?: string; input?: unknown; output?: unknown; python_module?: string }
      >;
      const filter = stringFlag(flags, 'filter')?.toLowerCase();
      const names = Object.keys(info)
        .filter(
          (name) =>
            !filter ||
            name.toLowerCase().includes(filter) ||
            info[name].display_name?.toLowerCase().includes(filter) ||
            info[name].category?.toLowerCase().includes(filter),
        )
        .sort();
      if (!flags.full) return names;
      return Object.fromEntries(
        names.map((name) => [
          name,
          {
            display_name: info[name].display_name,
            category: info[name].category,
            module: info[name].python_module,
            input: info[name].input,
            output: info[name].output,
          },
        ]),
      );
    },
  },
  {
    path: ['comfy', '<server>', 'models'],
    usage: '[<folder>]',
    summary: 'model folders, or the files in one (e.g. loras)',
    max: 1,
    run: async ({ positional, signal }) => {
      const server = findServer(positional[0]);
      return positional[1]
        ? comfyRequest(server, 'GET', `/models/${encodeURIComponent(positional[1])}`, undefined, signal)
        : comfyRequest(server, 'GET', '/models', undefined, signal);
    },
  },
  {
    path: ['comfy', '<server>', 'queue'],
    usage: '',
    summary: 'running and pending prompts',
    max: 0,
    run: async ({ positional, signal }) => {
      const queue = (await comfyRequest(findServer(positional[0]), 'GET', '/queue', undefined, signal)) as {
        queue_running?: unknown[][];
        queue_pending?: unknown[][];
      };
      const ids = (items: unknown[][] = []) => items.map((item) => item[1]);
      return { running: ids(queue.queue_running), pending: ids(queue.queue_pending) };
    },
  },
];
