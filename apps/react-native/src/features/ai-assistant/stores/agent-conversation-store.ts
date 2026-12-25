import { deleteAttachments } from '@/features/ai-assistant/attachments';
import { disposeChatRuntime } from '@/features/ai-assistant/chat-runtime';
import { AGENT_SCOPE, FIRST_CONVERSATION_ID } from '@/features/ai-assistant/conversations';
import { useChatInboxStore } from '@/features/ai-assistant/stores/chat-inbox-store';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { generateUUID } from '@/utils/uuid';
import { chatStorage } from './chat-storage';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Which conversation the Agent screen shows. The transcripts themselves are
 * chat sessions (`agent:<id>`), and the list is derived from them: a new
 * conversation joins it once its first turn is saved.
 */
interface AgentConversationState {
  currentId: string;
  open: (id: string) => void;
  /** Delete a conversation's transcript and waiting notes; deleting the open one starts a new one. */
  remove: (id: string, scope?: string) => void;
}

export const useAgentConversationStore = create<AgentConversationState>()(
  persist(
    (set, get) => ({
      currentId: FIRST_CONVERSATION_ID,
      open: (id) => set({ currentId: id }),
      remove: (id, scope = AGENT_SCOPE) => {
        // A turn still running in it stops; its attachments go with it.
        disposeChatRuntime({ scope, id });
        deleteAttachments(useChatSessionStore.getState().sessions[`${scope}:${id}`]?.messages ?? []);
        useChatSessionStore.getState().clearSession(scope, id);
        useChatInboxStore.getState().clear(`${scope}:${id}`);
        if (scope === AGENT_SCOPE && get().currentId === id) set({ currentId: generateUUID() });
      },
    }),
    {
      name: 'agent-conversation-storage',
      ...chatStorage<AgentConversationState, 'currentId'>('currentId', (value) => {
        if (typeof value !== 'string' || !value) throw new Error('Invalid conversation selection');
        return value;
      }),
      partialize: (state) => ({ currentId: state.currentId }),
    },
  ),
);
