import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { validateHost, validatePort } from '@/services/network';
import { pick, PortalError, stringFlag, type Subcommand } from './core';
import { storeKey } from '@/features/keys/services/keys';
import { serverSecretId } from '@/services/secrets/catalog';

const servers = () => useServersStore.getState();

export function findServer(query: string): Server {
  return pick(
    servers().servers,
    query,
    'server',
    (server) => server.id,
    (server) => server.name,
  );
}

function serverJson(server: Server) {
  return {
    id: server.id,
    name: server.name,
    host: server.host,
    port: server.port,
    ssl: server.useSSL.toLowerCase(),
    status: server.status,
    latencyMs: server.latency,
    gpuName: server.gpuName,
  };
}

// A saved connection has the same health check regardless of how it was originally added.
async function refresh(query: string) {
  const server = findServer(query);
  await servers().refreshServer(server.id);
  return serverJson(findServer(server.id));
}

export const serverCommands: Subcommand[] = [
  {
    path: ['server', 'list'],
    usage: '',
    summary: 'saved ComfyUI connections and their last known status',
    max: 0,
    run: async () => servers().servers.map(serverJson),
  },
  {
    path: ['server', 'get'],
    usage: '<server>',
    summary: 'refresh and show a saved connection',
    min: 1,
    max: 1,
    run: ({ positional }) => refresh(positional[0]),
  },
  {
    path: ['server', 'status'],
    usage: '<server>',
    summary: 'check whether a saved ComfyUI server is online',
    min: 1,
    max: 1,
    run: ({ positional }) => refresh(positional[0]),
  },
  {
    path: ['server', 'add'],
    usage: '--name N --host H [--port 8188] [--ssl auto|always|never] [--token T]',
    summary: 'save a ComfyUI connection',
    values: ['name', 'host', 'port', 'ssl', 'token'],
    max: 0,
    run: async ({ flags }) => {
      const name = stringFlag(flags, 'name');
      const host = stringFlag(flags, 'host') ?? '';
      const port = stringFlag(flags, 'port') ?? '8188';
      if (!name) throw new PortalError(2, '--name is required');
      const invalid = validateHost(host) || validatePort(port);
      if (invalid) throw new PortalError(4, invalid);
      const ssl = (stringFlag(flags, 'ssl') ?? 'auto').toLowerCase();
      if (!['auto', 'always', 'never'].includes(ssl)) throw new PortalError(2, '--ssl is auto, always or never');
      const id = servers().addServer({
        name,
        host,
        port: Number(port),
        useSSL: (ssl[0].toUpperCase() + ssl.slice(1)) as Server['useSSL'],
      });
      // A token goes to the vault, like one typed into Add server.
      const token = stringFlag(flags, 'token');
      if (token) await storeKey(serverSecretId(id), token);
      await servers()
        .refreshServer(id)
        .catch(() => {});
      return serverJson(findServer(id));
    },
  },
  {
    path: ['server', 'rm'],
    usage: '<server>',
    summary: 'forget a connection on this device only',
    min: 1,
    max: 1,
    run: async ({ positional }) => {
      const server = findServer(positional[0]);
      if (!(await servers().removeServer(server.id))) throw new PortalError(1, 'Could not remove this connection.');
      return {
        removed: server.id,
        name: server.name,
        ...(server.cloud ? { warning: 'Removing this connection does not stop provider charges.' } : {}),
      };
    },
  },
];
