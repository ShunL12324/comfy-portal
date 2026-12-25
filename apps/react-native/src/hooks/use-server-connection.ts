import { sameConnection } from '@/features/server/utils/connection-identity';
import { useServersStore } from '@/features/server/stores/server-store';
import { useShallow } from 'zustand/react/shallow';

/** Subscribe to the destination and credentials, ignoring name edits and live metrics. */
export function useServerConnection(serverId: string | undefined) {
  return useServersStore(
    useShallow((state) => {
      const server = state.servers.find((s) => s.id === serverId);
      if (!server) return undefined;
      const { id, host, port, useSSL, tokenSlot, token } = server;
      return { id, host, port, useSSL, tokenSlot, token };
    }),
  );
}

export type ServerConnection = NonNullable<ReturnType<typeof useServerConnection>>;

export function connectionIsCurrent(connection: ServerConnection) {
  return sameConnection(
    connection,
    useServersStore.getState().servers.find((s) => s.id === connection.id),
  );
}
