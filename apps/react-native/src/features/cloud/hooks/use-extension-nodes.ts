import { useEffect, useState } from 'react';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { extensionNodes, readObjectInfo, type ExtensionNode } from '@/services/extension-nodes';

type Request = { server: Server; folder: string };

export type NodesRead =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'failed' }
  | { state: 'ready'; nodes: ExtensionNode[]; readAt: number };

/** The user's choice lasts only for this opening of the extension. An address or
 * token edit invalidates the choice. Name, latency and status updates do not. */
export function useExtensionNodes(folder: string | null) {
  const servers = useServersStore((state) => state.servers);
  const [request, setRequest] = useState<Request>();
  const [result, setResult] = useState<{ request: Request; read: NodesRead }>();
  const selected =
    request && folder === request.folder ? servers.find((item) => sameConnection(item, request.server)) : undefined;
  const active = selected ? request : undefined;

  if (request && !active) {
    setRequest(undefined);
    setResult(undefined);
  }

  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    let current = true;
    readObjectInfo(active.server, controller.signal)
      .then(({ info, readAt }) => {
        if (current)
          setResult({ request: active, read: { state: 'ready', nodes: extensionNodes(info, active.folder), readAt } });
      })
      .catch(() => {
        if (current) setResult({ request: active, read: { state: 'failed' } });
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      current = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [active]);

  const choose = (id: string) => {
    const server = servers.find((item) => item.id === id);
    if (server && folder) setRequest({ server, folder });
  };
  const read: NodesRead = !active ? { state: 'none' } : result?.request === active ? result.read : { state: 'loading' };
  return { read, selected, servers, choose };
}
