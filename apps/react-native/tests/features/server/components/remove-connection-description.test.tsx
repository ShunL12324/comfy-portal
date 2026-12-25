import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { Text } from 'react-native';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { usePendingJobsStore } from '@/features/generation/stores/pending-jobs-store';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { RemoveConnectionDescription } from '@/features/server/components/remove-connection-description';
import { useServersStore } from '@/features/server/stores/server-store';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { serverSecretId } from '@/services/secrets/catalog';

jest.mock('@/features/server/utils/server-sync', () => ({}));

const id = 'studio';
const other = 'studio-backup';
let tree: ReactTestRenderer;

function addChat(serverId: string, workflowId = 'workflow') {
  useChatSessionStore
    .getState()
    .setMessages(serverId, workflowId, [
      { id: 'message', role: 'user', parts: [{ type: 'text', text: 'Change the prompt' }] },
    ]);
}

function addPending(serverId: string, promptId: string) {
  usePendingJobsStore.getState().addJob({ serverId, promptId, workflowId: 'workflow', queuedAt: 1 });
}

function description() {
  return tree.root.findByType(RemoveConnectionDescription).children.join('');
}

beforeEach(async () => {
  useServersStore.setState({
    servers: [{ id, name: 'Studio', host: 'studio', port: 8188, status: 'offline', useSSL: 'Auto' }],
  });
  useWorkflowStore.setState({ bindings: [], assets: [], workflow: [] });
  useChatSessionStore.setState({ sessions: {} });
  useKeyIndexStore.setState({ entries: {} });
  usePendingJobsStore.setState({ jobs: [] });
  await act(async () => {
    tree = create(
      <Text>
        <RemoveConnectionDescription serverId={id} />
      </Text>,
    );
  });
});

afterEach(() => act(() => tree.unmount()));

test('keeps the no-loss case scoped to the selected server and ignores empty chats', () => {
  act(() => {
    addChat(other);
    addChat('agent');
    useChatSessionStore.getState().setMessages(id, 'empty', []);
    useKeyIndexStore.getState().put(serverSecretId(other), {});
    addPending(other, 'one');
  });
  expect(description()).toBe('studio:8188 · Local results and server files are kept.');
});

test('counts only the workflows affected by this removal', () => {
  act(() => {
    for (const serverId of [id, other]) {
      useWorkflowStore.getState().addWorkflow({ name: 'Portrait', serverId, data: {}, addMethod: 'file' });
    }
  });
  expect(description()).toContain('1 workflow will stay in history.');
});

test('warns about this connection’s saved chats', () => {
  act(() => addChat(id));
  expect(description()).toContain('1 conversation will stay on this device.');
});

test('warns about an indexed token and a legacy token still on the connection', () => {
  act(() => {
    useKeyIndexStore.getState().put(serverSecretId(id), {});
  });
  expect(description()).toContain('The saved token will be removed.');
  act(() => {
    useKeyIndexStore.getState().remove(serverSecretId(id));
    useServersStore.getState().updateServer(id, { token: 'legacy-test-value' });
  });
  expect(description()).toContain('The saved token will be removed.');
  expect(description()).not.toContain('legacy-test-value');
});

test('updates the affected run count as results arrive and keeps the rental billing warning', () => {
  act(() => {
    addChat(id, 'one');
    addChat(id, 'two');
    useKeyIndexStore.getState().put(serverSecretId(id), {});
    addPending(id, 'one');
    addPending(id, 'two');
    addPending(other, 'two');
    useServersStore.getState().updateServer(id, {
      cloud: { provider: 'vast', instanceId: 3, pricePerHour: 0.5, startedAt: 0 },
    });
  });
  expect(description()).toContain('The saved token will be removed. 2 conversations will stay on this device.');
  expect(description()).toContain('This stops tracking 2 active jobs. It won’t cancel them on the server.');
  expect(description()).toContain('billing continues');
  expect(description()).toContain('Manage instance #3 at Vast.ai.');
  expect(description()).toContain('Local results and server files are kept.');
  act(() => {
    usePendingJobsStore.getState().removeJob(id, 'one');
  });
  expect(description()).toContain('1 active job. It won’t cancel it');
  act(() => {
    usePendingJobsStore.getState().removeJob(id, 'two');
  });
  expect(description()).not.toContain('active job');
});
