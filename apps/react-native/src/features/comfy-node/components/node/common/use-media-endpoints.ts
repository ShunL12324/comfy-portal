import { useEffect, useState } from 'react';
import { connectionIsCurrent, type ServerConnection } from '@/hooks/use-server-connection';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { generateUUID } from '@/utils/uuid';
import { buildServerUrl } from '@/services/network';

// One opaque cache key per live destination. Retire it when the address or
// credentials change, even if no picker is mounted at the time.
export type MediaScope = { key: string };
const scopes = new Map<string, MediaScope>();
function scopeFor(id: string) {
  const saved = scopes.get(id);
  if (saved) return saved;
  const scope = { key: generateUUID() };
  scopes.set(id, scope);
  const unsubscribe = useServersStore.subscribe((next, previous) => {
    const before = previous.servers.find((s) => s.id === id);
    const after = next.servers.find((s) => s.id === id);
    if (!sameConnection(before, after)) {
      scopes.delete(id);
      unsubscribe();
    }
  });
  return scope;
}

type Endpoints = { connection: ServerConnection; view: string; query: string; scope: MediaScope };

/** Resolve the URLs and their credentials as a unit. An old URL must never
 * survive even one render with a new connection's token. */
export function useMediaEndpoints(connection: ServerConnection | undefined, video = false) {
  const [resolved, setResolved] = useState<Endpoints>();
  useEffect(() => {
    if (!connection || !connectionIsCurrent(connection)) return;
    let active = true;
    const { useSSL, host, port } = connection;
    void Promise.all([
      buildServerUrl(useSSL, host, port, '/view'),
      video ? buildServerUrl(useSSL, host, port, '/vhs/queryvideo') : '',
    ]).then(
      ([view, query]) => {
        if (active && connectionIsCurrent(connection)) {
          setResolved({ connection, view, query, scope: scopeFor(connection.id) });
        }
      },
      () => {
        if (active) setResolved(undefined);
      },
    );
    return () => {
      active = false;
    };
  }, [connection, video]);
  return resolved?.connection === connection ? resolved : undefined;
}
