import {
  NodeSchema,
  clearNodeSchemaCache,
  getNodeSchema,
  getNodeSchemaCacheVersion,
  subscribeNodeSchemaCache,
} from '@/services/node-schema';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { connectionIsCurrent, useServerConnection, type ServerConnection } from './use-server-connection';

type Result = {
  connection: ServerConnection;
  classType: string;
  version: number;
  schema: NodeSchema | null;
  failed: boolean;
};

/** A mounted picker needs to distinguish an empty inventory from loading and failure. */
export function useNodeSchemaResult(connection: ServerConnection | undefined, classType: string | undefined) {
  const [result, setResult] = useState<Result>();
  const version = useSyncExternalStore(subscribeNodeSchemaCache, getNodeSchemaCacheVersion, getNodeSchemaCacheVersion);

  // A manual refresh can fail before React runs the new effect. Give both
  // callers the very same promise, including that failure, instead of retrying.
  const manual = useRef<
    | { connection: ServerConnection; classType: string; version: number; task: ReturnType<typeof getNodeSchema> }
    | undefined
  >(undefined);
  const refresh = useCallback(async () => {
    if (!connection || !classType || !connectionIsCurrent(connection))
      throw new Error('Server unavailable. Reconnect and try again.');
    clearNodeSchemaCache(connection.id);
    const task = getNodeSchema(connection.id, classType);
    manual.current = { connection, classType, version: getNodeSchemaCacheVersion(), task };
    await task;
  }, [connection, classType]);

  useEffect(() => {
    if (!connection || !classType || !connectionIsCurrent(connection)) return;
    const pending = manual.current;
    manual.current = undefined;
    const task =
      pending?.connection === connection && pending.classType === classType && pending.version === version
        ? pending.task
        : getNodeSchema(connection.id, classType);
    let cancelled = false;
    const finish = (schema: NodeSchema | null, failed: boolean) => {
      if (!cancelled) setResult({ connection, classType, version, schema, failed });
    };
    task.then(
      (schema) => finish(schema, false),
      () => finish(null, true),
    );
    return () => {
      cancelled = true;
    };
  }, [connection, classType, version]);

  // Withhold stale options in this render, before passive effect cleanup.
  if (result && result.connection === connection && result.classType === classType && result.version === version) {
    return { result, refresh };
  }
  return { result: undefined, refresh };
}

/** When unavailable, editors fall back to the values in the workflow. */
export function useNodeSchema(serverId: string | undefined, classType: string | undefined) {
  const connection = useServerConnection(serverId);
  return useNodeSchemaResult(connection, classType).result?.schema ?? null;
}
