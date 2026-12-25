import { useMemo } from 'react';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Workflow } from '../types';
import { EMPTY_NODE_DISPLAY, type NodeDisplay } from '../utils/node-display';
import { initialPins } from '../utils/run-nodes';
import { guardedLibraryStorage, useLibraryRead, type LibraryPhase } from './library-storage';
import { NODE_SETTINGS_VERSION, readNodeSettings } from './node-settings-storage';
import { useWorkflowStore } from './workflow-store';

interface Saved {
  displays: Record<string, NodeDisplay>;
}
interface NodeDisplayState extends Saved {
  togglePin: (workflowId: string, id: string, initial: string[]) => void;
  updateBypasses: (workflowId: string, change: (display: NodeDisplay) => NodeDisplay) => void;
  setBypassed: (workflowId: string, key: string, bypassed: boolean) => void;
}

export const useNodeRead = create<LibraryPhase>(() => 'reading');
const persistence = guardedLibraryStorage<NodeDisplayState, Saved>(useNodeRead.getState, useNodeRead.setState);

export const useNodeDisplayStore = create<NodeDisplayState>()(
  persist(
    (set, get) => {
      const update = (id: string, change: (current: NodeDisplay) => NodeDisplay) => {
        if (useNodeRead.getState() !== 'ready' || useLibraryRead.getState().workflows !== 'ready') return;
        const { displays } = get();
        const current = displays[id] ?? EMPTY_NODE_DISPLAY;
        const next = change(current);
        if (next !== current) set({ displays: { ...displays, [id]: next } });
      };
      return {
        displays: {},
        togglePin: (workflowId, id, initial) =>
          update(workflowId, (display) => {
            const pins = display.pinnedIds ?? initial;
            return {
              ...display,
              pinnedIds: pins.includes(id) ? pins.filter((pin) => pin !== id) : [id, ...pins],
            };
          }),
        updateBypasses: update,
        setBypassed: (workflowId, key, bypassed) =>
          update(workflowId, (display) => {
            if (display.bypassed.includes(key) === bypassed) return display;
            return {
              ...display,
              bypassed: bypassed ? [...display.bypassed, key] : display.bypassed.filter((entry) => entry !== key),
            };
          }),
      };
    },
    {
      name: 'workflow-node-display',
      version: NODE_SETTINGS_VERSION,
      skipHydration: true,
      storage: { ...persistence.storage, getItem: readNodeSettings },
      onRehydrateStorage: persistence.onRehydrateStorage,
      partialize: ({ displays }) => ({ displays }),
    },
  ),
);

let opening: Promise<void> | undefined;

/** Only the root starts a read. Concurrent mounts and retries share one commit. */
export function startNodeSettings() {
  if (useNodeRead.getState() === 'ready') return Promise.resolve();
  return (opening ??= Promise.resolve().then(async () => {
    try {
      if (useNodeRead.getState() === 'failed' && useLibraryRead.getState().workflows === 'failed')
        await useWorkflowStore.persist.rehydrate();
      await useNodeDisplayStore.persist.rehydrate();
    } finally {
      opening = undefined;
    }
  }));
}

/** A saved work inherits pins, never the binding's bypasses. Rendering cannot write to either key. */
export function useNodeSelection(id: string, workflow: Workflow, originalId?: string) {
  const display = useNodeDisplayStore((state) => state.displays[id] ?? EMPTY_NODE_DISPLAY);
  const inherited = useNodeDisplayStore((state) => (originalId ? state.displays[originalId]?.pinnedIds : undefined));
  const pins = useMemo(
    () => (display.pinnedIds ?? inherited ?? initialPins(workflow)).filter((key) => Object.hasOwn(workflow, key)),
    [display.pinnedIds, inherited, workflow],
  );
  return { display, pins };
}

export function getNodeDisplay(workflowId: string): NodeDisplay {
  return useNodeDisplayStore.getState().displays[workflowId] ?? EMPTY_NODE_DISPLAY;
}
