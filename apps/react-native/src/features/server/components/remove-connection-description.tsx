import { conversationTarget } from '@/features/ai-assistant/agent-context';
import { visiblePendingJobs } from '@/features/generation/utils/queue-items';
import { listConversations } from '@/features/ai-assistant/conversations';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { useKeyEntry } from '@/features/keys/stores/key-index-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { serverSecretId } from '@/services/secrets/catalog';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { displayAddress, legacyConnectionNotice } from '../utils/connection-form';
import { counted } from '@/utils/counted';

/** Mounted inside the open confirm so its consequences follow downloads and edits until the user decides. */
export function RemoveConnectionDescription({ serverId }: { serverId: string }) {
  const server = useServersStore((state) => state.servers.find((item) => item.id === serverId));
  const workflows = useWorkflowStore((state) => state.workflow.filter((item) => item.serverId === serverId).length);
  const chats = useChatSessionStore(
    (state) =>
      listConversations(state.sessions, serverId).length +
      listConversations(state.sessions).filter((item) => {
        const target = conversationTarget(item.id);
        return target?.kind === 'server' && target.id === serverId;
      }).length,
  );
  const token = useKeyEntry(serverSecretId(serverId, server?.tokenSlot));
  // A run can have multiple outputs, some already saved. Only the number of affected runs is known.
  const pending = usePendingJobsStore((state) => visiblePendingJobs(state.jobs, server).length);
  const impact = [
    workflows > 0 && counted(workflows, 'workflow', 'workflows').text + ' will stay in history.',
    (token || server?.token) && 'The saved token will be removed.',
    chats > 0 && counted(chats, 'conversation', 'conversations').text + ' will stay on this device.',
    pending > 0 &&
      'This stops tracking ' +
        counted(pending, 'active job', 'active jobs').text +
        '. It won’t cancel ' +
        (pending === 1 ? 'it' : 'them') +
        ' on the server.',
    'Local results and server files are kept.',
    legacyConnectionNotice(server?.cloud),
  ]
    .filter(Boolean)
    .join(' ');
  return server ? displayAddress(server) + ' · ' + impact : impact;
}
