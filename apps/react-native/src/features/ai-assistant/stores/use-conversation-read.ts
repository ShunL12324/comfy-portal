import { useEffect } from 'react';
import { useAgentConversationStore } from './agent-conversation-store';
import { useChatInboxStore } from './chat-inbox-store';
import { useChatSessionStore } from './chat-session-store';
import { useChatRead } from './chat-storage';

const stores = {
  sessions: () => useChatSessionStore.persist,
  inbox: () => useChatInboxStore.persist,
  currentId: () => useAgentConversationStore.persist,
};
const workflowParts = ['sessions', 'inbox'] as const;
const assistantParts = [...workflowParts, 'currentId'] as const;

export function useConversationRead(workflow = false) {
  const parts = workflow ? workflowParts : assistantParts;
  useEffect(() => {
    // Metro can defer each store until its first use. Resolve the dependencies here,
    // before mounting the chat that consumes them. Zustand starts each initial read once.
    for (const part of parts) stores[part]();
  }, [parts]);

  return useChatRead((state) => {
    const phases = parts.map((part) => state[part]);
    return phases.includes('failed') ? 'failed' : phases.includes('reading') ? 'reading' : 'ready';
  });
}

export function retryConversationRead(workflow = false) {
  for (const part of workflow ? workflowParts : assistantParts) {
    if (useChatRead.getState()[part] === 'failed') void stores[part]().rehydrate();
  }
}
