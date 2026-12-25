import {
  NodeSchema,
  getNodeSchemaCacheVersion,
  getNodeSchemas,
  subscribeNodeSchemaCache,
} from '@/services/node-schema';
import { useEffect, useState, useSyncExternalStore } from 'react';

const NONE: Record<string, NodeSchema | null> = {};

/**
 * Definitions for every class in a workflow, loaded together. A class is missing while it loads and
 * `null` when the server can't describe it; callers fall back to the workflow values meanwhile.
 * `classKey` is the sorted class list joined, so a new array with the same classes doesn't refetch.
 */
export function useNodeSchemas(serverId: string | undefined, classKey: string) {
  const [loaded, setLoaded] = useState<{
    serverId: string;
    classKey: string;
    cacheVersion: number;
    schemas: typeof NONE;
  }>();
  const cacheVersion = useSyncExternalStore(
    subscribeNodeSchemaCache,
    getNodeSchemaCacheVersion,
    getNodeSchemaCacheVersion,
  );

  useEffect(() => {
    if (!serverId || !classKey) return;
    let cancelled = false;
    getNodeSchemas(serverId, classKey.split('\n'))
      .then((result) => {
        if (!cancelled) setLoaded({ serverId, classKey, cacheVersion, schemas: result });
      })
      .catch(() => {
        // Offline editors fall back to the local graph.
        if (!cancelled)
          setLoaded({
            serverId,
            classKey,
            cacheVersion,
            schemas: Object.fromEntries(classKey.split('\n').map((name) => [name, null])),
          });
      });
    return () => {
      cancelled = true;
    };
  }, [serverId, classKey, cacheVersion]);

  return loaded && loaded.serverId === serverId && loaded.classKey === classKey && loaded.cacheVersion === cacheVersion
    ? loaded.schemas
    : NONE;
}
