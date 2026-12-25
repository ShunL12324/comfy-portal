import { useCallback, useEffect, useState } from 'react';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useWorkflowStore } from '../stores/workflow-store';
import { draftTarget, readSavedGraph, savedAsset } from '../services/reuse-source';
import type { Workflow } from '../types';

interface Reading {
  source: MediaAsset;
  graph?: Workflow;
  attempt: number;
}

/** Callers mount one instance per asset. A late read or a replacement at the
 * same ID must never enable a button the user pressed on a different piece. */
export function useSavedSettings(id: string) {
  const asset = useMediaStore((s) => s.assets.find((item) => item.id === id));
  const server = useServersStore((s) => s.servers.find((s) => s.id === asset?.serverId));
  const binding = useWorkflowStore((s) =>
    s.bindings.find((b) => b.id === asset?.workflowId && b.serverId === asset.serverId),
  );
  const [original] = useState(() => asset);
  const [reading, setReading] = useState<Reading>();
  const [attempt, setAttempt] = useState(0);
  const source = asset === original ? asset : undefined;
  useEffect(() => {
    if (!source) return;
    let mounted = true;
    void readSavedGraph(source).then((graph) => {
      if (mounted) setReading({ source, graph, attempt });
    });
    return () => {
      mounted = false;
    };
  }, [source, attempt]);

  const current = useCallback(() => {
    if (!source || !server || !binding || !draftTarget(source)) return false;
    const live = useServersStore.getState().servers.find((s) => s.id === server.id);
    const match = useWorkflowStore.getState().bindings.find((b) => b.id === binding.id && b.serverId === server.id);
    return savedAsset(id) === source && sameConnection(server, live) && match?.assetId === binding.assetId;
  }, [id, source, server, binding]);
  const ready = !!source && reading?.source === source && reading.attempt === attempt;
  return {
    source,
    server,
    current,
    loading: !!source && !ready,
    graph: ready ? reading.graph : undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}
