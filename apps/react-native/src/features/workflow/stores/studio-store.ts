import type { Server } from '@/features/server/types';
import { libraryStorage } from '@/features/workflow/stores/library-storage';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Studio choices belong to this installation. Store references, never a graph, address or credential. */
interface StudioState {
  selectedId?: string;
  recent: Record<string, string>;
  pinned: string[];
  select: (serverId: string) => void;
  opened: (serverId: string, workflowId: string) => void;
  togglePin: (workflowId: string) => void;
}

export const useStudioStore = create<StudioState>()(
  persist(
    (set) => ({
      recent: {},
      pinned: [],
      select: (selectedId) => set({ selectedId }),
      opened: (serverId, id) => set((state) => ({ recent: { ...state.recent, [serverId]: id } })),
      togglePin: (id) =>
        set(({ pinned }) => ({
          pinned: pinned.includes(id) ? pinned.filter((item) => item !== id) : [...pinned, id],
        })),
    }),
    {
      name: 'studio-preferences',
      ...libraryStorage<StudioState, Pick<StudioState, 'selectedId' | 'recent' | 'pinned'>>('preferences'),
      merge: (saved, current) => {
        const data = saved as Partial<StudioState> | undefined;
        return {
          ...current,
          selectedId: typeof data?.selectedId === 'string' ? data.selectedId : undefined,
          recent:
            data?.recent && typeof data.recent === 'object' && !Array.isArray(data.recent)
              ? Object.fromEntries(Object.entries(data.recent).filter(([, id]) => typeof id === 'string'))
              : {},
          pinned: Array.isArray(data?.pinned) ? [...new Set(data.pinned.filter((id) => typeof id === 'string'))] : [],
        };
      },
      partialize: ({ selectedId, recent, pinned }) => ({ selectedId, recent, pinned }),
    },
  ),
);

/** A stale preference must not make existing libraries unreachable. */
export function studioConnection(servers: readonly Server[], selectedId?: string) {
  return servers.find((server) => server.id === selectedId) ?? servers[0];
}
