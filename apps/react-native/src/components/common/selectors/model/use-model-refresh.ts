import { useCallback } from 'react';
import { useServersStore } from '@/features/server/stores/server-store';
import { connectionIsCurrent, useServerConnection } from '@/hooks/use-server-connection';
import { clearNodeSchemaCache } from '@/services/node-schema';

/** Keep the list and the header's receipt on the same connection. A different
 * folder's sync timestamp tells us nothing about this request. */
export function useModelRefresh(serverId: string, folders: string[]) {
  const connection = useServerConnection(serverId);
  const current = useCallback(() => !!connection && connectionIsCurrent(connection), [connection]);
  const folderKey = folders.join('\n');
  const refresh = useCallback(async () => {
    if (!current()) throw new Error('Server unavailable. Reconnect and try again.');
    const ok = await useServersStore
      .getState()
      .syncModels(serverId, { folders: folderKey.split('\n'), refreshPreviews: true });
    if (!ok || !current()) throw new Error('Couldn’t refresh models. Check the server connection and try again.');
    // A failed scan must leave the previous schema and model list available.
    clearNodeSchemaCache(serverId);
  }, [current, serverId, folderKey]);
  return { refresh, current };
}
