import { useServersStore } from '@/features/server/stores/server-store';
import { useState } from 'react';
import { contextConversationId } from '@/features/ai-assistant/agent-context';
import { AgentPage } from '@/features/ai-assistant/components/agent-page';
import { useLocalSearchParams } from 'expo-router';

/** Push above the caller. A link may reopen a real conversation, never invent one from an arbitrary ID. */
export default function ObjectAgentScreen() {
  const params = useLocalSearchParams<{
    assetId?: string;
    serverId?: string;
    environmentId?: string;
    task?: string;
    conversationId?: string;
  }>();
  return (
    <BoundAssistant
      key={JSON.stringify([params.assetId, params.serverId, params.environmentId, params.task, params.conversationId])}
      params={params}
    />
  );
}

function BoundAssistant({
  params,
}: {
  params: { assetId?: string; serverId?: string; environmentId?: string; task?: string; conversationId?: string };
}) {
  // Capture this visit's address revision locally. A deep link cannot supply it,
  // and editing the connection must not switch the open conversation's owner.
  const [origin] = useState(() =>
    contextConversationId(
      params,
      useServersStore.getState().servers.find(({ id }) => id === params.serverId)?.tokenSlot,
    ),
  );
  const conversationId = !origin && typeof params.conversationId === 'string' ? params.conversationId : undefined;
  return <AgentPage key={JSON.stringify([origin, conversationId])} origin={origin} conversationId={conversationId} />;
}
