import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { AgentPage, ConversationPage } from '@/features/ai-assistant/components/agent-page';
import { AssetAgent } from '@/features/ai-assistant/components/asset-agent';
import { AgentChat } from '@/features/ai-assistant/components/agent-chat/agent-chat';
import { createAssetAgent } from '@/features/ai-assistant/asset-context';
import { conversationTarget } from '@/features/ai-assistant/agent-context';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { useAgentConversationStore } from '@/features/ai-assistant/stores/agent-conversation-store';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { useChatRead } from '@/features/ai-assistant/stores/chat-storage';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { SearchField } from '@/components/ui/design-system/search-field';
import { ThemedBottomSheetModal } from '@/components/self-ui/themed-bottom-sheet-modal';
import { showToast } from '@/utils/toast';
import { generateUUID } from '@/utils/uuid';
import type { UIMessage } from 'ai';

jest.mock('@/utils/uuid', () => ({ generateUUID: jest.fn(() => 'fresh') }));
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn(), success: jest.fn() } }));
jest.mock('@/features/ai-assistant/attachments', () => ({ deleteAttachments: jest.fn() }));
jest.mock('@/features/ai-assistant/chat-runtime', () => ({ disposeChatRuntime: jest.fn() }));
jest.mock('@/features/ai-assistant/components/asset-source', () => ({ AssetSource: 'Asset' }));
jest.mock('@/features/agent/agent', () => ({ createPortalAgent: jest.fn(), resetAgentShell: jest.fn() }));
jest.mock('@/features/ai-assistant/asset-context', () => ({ createAssetAgent: jest.fn() }));
jest.mock('@/features/agent/uploads', () => ({ shellAttachments: {} }));
const mockEnvironments = [{ id: 'e', name: 'Qwen image' }];
const mockServers = [
  {
    id: 's',
    name: 'Studio',
    host: 'studio.local',
    port: 8188,
    useSSL: 'Auto',
    tokenSlot: undefined as string | undefined,
  },
];
jest.mock('@/features/cloud/stores/environment-store', () => ({
  useEnvironmentStore: (select: any) => select({ environments: mockEnvironments }),
}));
jest.mock('@/features/gallery/stores/media-store', () => ({
  useMediaStore: (select: any) =>
    select({
      assets: [
        { id: 'a', metadata: {} },
        { id: 'b:1', metadata: {} },
      ],
    }),
}));
jest.mock('@/hooks/use-device-layout', () => ({ usePageGutter: () => 21 }));
jest.mock('@/components/self-ui/empty-state', () => ({ EmptyState: 'EmptyState' }));
jest.mock('@/components/ui/design-system/close-button', () => ({ CloseButton: 'Close' }));
jest.mock('@/features/server/stores/server-store', () => ({
  useServersStore: (select: any) => select({ servers: mockServers }),
}));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: ({ bar, children }: any) => (
    <>
      {bar}
      {children}
    </>
  ),
  useFloatingBar: () => ({ floating: { top: 0 } }),
}));
jest.mock('@/components/layout/app-bar', () => ({
  AppBar: ({ titleElement, rightElement }: any) => (
    <>
      {titleElement}
      {rightElement}
    </>
  ),
}));
jest.mock('@/components/ui/design-system/bar-actions', () => ({ BarIcon: 'Button' }));
jest.mock('@/components/ui/design-system/overlays', () => ({ SheetHeader: 'Header', Sheet: 'Sheet' }));
jest.mock('@/components/ui/design-system/popover-menu', () => ({
  MenuAction: 'MenuAction',
  MenuSeparator: 'Separator',
}));
jest.mock('@/components/ui/design-system/search-field', () => ({ SearchField: 'Search', SearchNoMatch: 'NoMatch' }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'RowButton' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Row: 'Row',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/rotating-spinner', () => ({ RotatingSpinner: 'Spinner' }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'Confirm' }));
jest.mock('@/components/self-ui/adaptive-sheet-components', () => ({
  AdaptiveFlatList: ({ data, renderItem, ListEmptyComponent }: any) =>
    data.length
      ? data.map((item: any) => jest.requireActual('react').cloneElement(renderItem({ item }), { key: item.id }))
      : ListEmptyComponent,
}));
jest.mock('@/constants/icons', () => new Proxy({}, { get: (_, k) => String(k) }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 34 }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));

const mockClear = jest.fn(),
  mockPresent = jest.fn(),
  mockDismiss = jest.fn();
jest.mock('@/features/ai-assistant/components/agent-chat/agent-chat', () => {
  const React = jest.requireActual('react');
  return {
    AgentChat: React.forwardRef(function TestChat({ source }: any, ref: any) {
      React.useImperativeHandle(ref, () => ({ clearChat: mockClear }));
      return source ?? null;
    }),
  };
});
jest.mock('@/components/self-ui/themed-bottom-sheet-modal', () => {
  const React = jest.requireActual('react');
  return {
    ThemedBottomSheetModal: React.forwardRef(function TestSheet({ children }: any, ref: any) {
      React.useImperativeHandle(ref, () => ({ present: mockPresent, dismiss: mockDismiss }));
      return children;
    }),
  };
});

let tree: ReactTestRenderer;
const session = (text: string, lastUpdated: number) => ({
  lastUpdated,
  messages: [{ id: 'u', role: 'user', parts: [{ type: 'text', text }] } as UIMessage],
});
const chat = () => tree.root.findByType(AgentChat).props;
const action = (id: string) => tree.root.findByProps({ testID: id }).props;
const press = (id: string) =>
  act(() => {
    action(id).onPress();
  });
const dismiss = () => act(() => tree.root.findByType(ThemedBottomSheetModal).props.onDismiss());
const confirm = () => tree.root.findAllByType(ConfirmDialog).find((c) => c.props.isOpen)!.props;
const open = (page = <AgentPage />) => {
  act(() => {
    tree = create(page);
  });
};
const menu = (key: string) => {
  press('agent-title-menu');
  const sheet = () => tree.root.findByProps({ title: 'Assistant', open: true });
  const label: Record<string, string> = {
    delete: 'Delete conversation',
    settings: 'AI settings',
    clear: 'Clear conversation',
  };
  act(() => sheet().findByProps({ label: label[key] }).props.onPress());
  act(() => tree.root.findByProps({ title: 'Assistant', open: false }).props.onDismiss());
};
const active = () => act(() => chat().onConversationStateChange({ hasMessages: true, isBusy: false }));
const records = () => useChatSessionStore.getState().sessions;

beforeEach(() => {
  jest.clearAllMocks();
  mockServers[0].tokenSlot = undefined;
  useChatRead.setState({ currentId: 'ready', sessions: 'ready', inbox: 'ready' });
  useAgentConversationStore.setState({ currentId: 'conv-1' });
  useAgentActivityStore.setState({ runs: {} });
  useChatSessionStore.setState({
    sessions: {
      'agent:conv-1': session('Qwen', 50),
      'agent:asset:a': session('Same photo', 60),
      'agent:asset:b:1': session('Same photo', 70),
      'server:workflow': session('A separate run', 80),
    },
  });
});
afterEach(() => act(() => tree?.unmount()));

test('the setup entry opens the saved conversation, cancellation preserves it, and confirmation clears only its chat', () => {
  open();
  active();
  expect(chat().session.id).toBe('conv-1');
  menu('delete');
  expect(confirm().title).toBe('Delete this conversation?');
  expect(confirm().description).toContain('“Qwen” Its messages');
  expect(confirm().description).not.toContain('\n\n');
  act(() => confirm().onClose());
  expect(chat().session.id).toBe('conv-1');
  expect(mockClear).not.toHaveBeenCalled();
  menu('delete');
  act(() => confirm().onConfirm());
  expect(mockClear).toHaveBeenCalledTimes(1);
});
test('history finds one title, commits only once after dismissal and distinguishes identical titles by ID', () => {
  open();
  press('agent-history');
  expect(mockPresent).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({ testID: 'conversation-workflow' })).toHaveLength(0);
  const search = (q: string) => act(() => tree.root.findByType(SearchField).props.onChange(q));
  search(' QwEn ');
  expect(action('conversation-conv-1').accessibilityLabel).toBe('Qwen');
  expect(tree.root.findAllByProps({ testID: 'conversation-asset:a' })).toHaveLength(0);
  search('');
  expect(action('conversation-asset:b:1').accessibilityLabel).toBe('Same photo, 1 of 2');
  expect(action('conversation-asset:a').accessibilityLabel).toBe('Same photo, 2 of 2');
  press('conversation-asset:b:1');
  press('conversation-asset:a');
  expect(mockDismiss).toHaveBeenCalledTimes(1);
  expect(chat().session.id).toBe('conv-1');
  dismiss();
  dismiss();
  expect(chat().session.id).toBe('asset:b:1');
  expect(chat().source.props.assetId).toBe('b:1');
  expect(chat().createAgent).toBe(createAssetAgent);
  expect(useAgentConversationStore.getState().currentId).toBe('asset:b:1');
});
test('the viewer is scoped to its original, including fresh conversations and a return to an older one', () => {
  const onOpenSettings = jest.fn();
  open(<AssetAgent assetId="b:1" onOpenDraft={jest.fn()} onOpenSettings={onOpenSettings} onClose={jest.fn()} />);
  expect(tree.root.findAllByProps({ testID: 'conversation-asset:a' })).toHaveLength(0);
  menu('settings');
  expect(onOpenSettings).toHaveBeenCalledTimes(1);
  expect(tree.root.findAllByProps({ label: 'Reset sandbox' })).toHaveLength(0);
  press('conversation-new');
  dismiss();
  expect(chat().session.id).toBe('thread:fresh:asset:b:1');
  expect(conversationTarget(chat().session.id)).toEqual({ kind: 'asset', id: 'b:1' });
  expect(chat().createAgent).toBe(createAssetAgent);
  jest.mocked(generateUUID).mockReturnValueOnce('another');
  press('conversation-new');
  dismiss();
  expect(chat().session.id).toBe('thread:another:asset:b:1');
  press('conversation-asset:b:1');
  dismiss();
  expect(chat().session.id).toBe('asset:b:1');
});
test('a pending choice disappearing before dismissal never opens a replacement or a new thread', () => {
  open();
  press('conversation-asset:a');
  act(() => useChatSessionStore.getState().clearSession('agent', 'asset:a'));
  dismiss();
  expect(chat().session.id).toBe('conv-1');
  expect(showToast.info).toHaveBeenCalledWith('Conversation no longer available');
});
test('confirmation applies to the original transcript only, even if the subject and ID still match', () => {
  open();
  press('conversation-delete-asset:a');
  act(() => useChatSessionStore.getState().setMessages('agent', 'asset:a', session('New question', 100).messages));
  act(() => confirm().onConfirm());
  expect(records()['agent:asset:a']).toBeDefined();
  expect(showToast.info).toHaveBeenCalled();
  press('conversation-delete-asset:a');
  act(() => confirm().onConfirm());
  expect(records()['agent:asset:a']).toBeUndefined();
  expect(records()['agent:asset:b:1']).toBeDefined();
  expect(chat().session.id).toBe('conv-1');
});
test('the live bar can open the first turn before storage, without duplication once saved', () => {
  const run = { conversationId: 'server:green', title: 'Status', line: 'Reading', since: 60, stop: jest.fn() };
  useAgentActivityStore.getState().report(run.conversationId, run);
  open(<AgentPage conversationId="server:green" />);
  expect(chat().session.id).toBe('server:green');
  expect(action('conversation-delete-server:green').disabled).toBe(true);
  act(() => useChatSessionStore.getState().setMessages('agent', run.conversationId, session('Status', 90).messages));
  expect(tree.root.findAllByProps({ testID: 'conversation-server:green' })).toHaveLength(1);
});
test('a missing explicit link never mounts another conversation', () => {
  open(<AgentPage conversationId="unknown" />);
  expect(tree.root.findAllByType(AgentChat)).toHaveLength(0);
  press('conversation-conv-1');
  dismiss();
  expect(chat().session.id).toBe('conv-1');
});
test('a failed initial read mounts no runtime until a saved selection can be read', () => {
  useChatRead.setState({ sessions: 'failed' });
  open();
  expect(tree.root.findAllByType(AgentChat)).toHaveLength(0);
  act(() => useChatRead.setState({ sessions: 'ready' }));
  expect(chat().session.id).toBe('conv-1');
});

test('a fresh conversation from Settings can leave an old result, while reopening history retains its scope', () => {
  useAgentConversationStore.setState({ currentId: 'asset:b:1' });
  open();
  expect(chat().createAgent).toBe(createAssetAgent);
  press('conversation-new');
  dismiss();
  expect(chat().session.id).toBe('fresh');
  expect(chat().createAgent).not.toBe(createAssetAgent);
  press('conversation-asset:b:1');
  dismiss();
  expect(chat().createAgent).toBe(createAssetAgent);
});

test('clear keeps the current thread while delete starts an empty conversation', () => {
  open();
  active();
  menu('clear');
  expect(confirm().title).toBe('Clear conversation?');
  act(() => confirm().onConfirm());
  expect(mockClear).toHaveBeenCalledTimes(1);
  expect(chat().session.id).toBe('conv-1');
  active();
  menu('delete');
  act(() => confirm().onConfirm());
  expect(chat().session.id).toBe('fresh');
});
test('an attached draft alone can be cleared without offering to delete an empty thread', () => {
  open();
  press('agent-new');
  act(() => chat().onConversationStateChange({ isBusy: false, dirty: true, hasMessages: false }));
  expect(tree.root.findAllByProps({ label: 'Delete conversation' })).toHaveLength(0);
  const current = chat().session.id;
  menu('clear');
  act(() => confirm().onClose());
  expect(chat().session.id).toBe(current);
  expect(mockClear).not.toHaveBeenCalled();
  menu('clear');
  act(() => confirm().onConfirm());
  expect(mockClear).toHaveBeenCalledTimes(1);
});
test('changing an address retires this thread without moving it to another machine', () => {
  open(<AgentPage origin="server:s" />);
  expect(chat().readOnly).toBe(false);
  mockServers[0].tokenSlot = 'next';
  act(() => tree.update(<AgentPage origin="server:s" />));
  expect(chat().readOnly).toBe(true);
  expect(chat().session.id).toBe('server:s');
});
test('search also finds the source and transcript, duplicate titles keep their position after filtering', () => {
  act(() => {
    useChatSessionStore.getState().setMessages('agent', 'server:s', session('Qwen', 70).messages);
    useChatSessionStore
      .getState()
      .setMessages('agent', 'environment:e', [
        ...session('Other', 55).messages,
        { ...session('warm winter', 60).messages[0], id: 'u2' },
      ]);
  });
  open();
  const search = (q: string) => act(() => tree.root.findByType(SearchField).props.onChange(q));
  search('studio.local');
  expect(action('conversation-server:s').accessibilityLabel).toContain('Studio · studio.local:8188');
  expect(action('conversation-server:s').accessibilityLabel).toContain('1 of 2');
  search('Winter');
  expect(action('conversation-environment:e').accessibilityLabel).toContain('Qwen image');
  expect(tree.root.findAllByProps({ testID: 'conversation-server:s' })).toHaveLength(0);
});
test('Run history restores only conversations belonging to that workflow and never changes the general selection', () => {
  act(() =>
    useChatSessionStore.getState().setMessages('server', 'thread:two:workflow', session('Second run', 60).messages),
  );
  const show = jest.fn().mockReturnValue(null);
  open(
    <ConversationPage
      onClose={jest.fn()}
      origin="workflow"
      workspace={{ scope: 'server', title: 'Test', render: show, forget: jest.fn() }}
    />,
  );
  expect(show.mock.calls.at(-1)?.[0]).toBe('thread:two:workflow');
  expect(tree.root.findAllByProps({ testID: 'conversation-conv-1' })).toHaveLength(0);
  press('conversation-workflow');
  dismiss();
  expect(show.mock.calls.at(-1)?.[0]).toBe('workflow');
  press('conversation-new');
  dismiss();
  expect(show.mock.calls.at(-1)?.[0]).toBe('thread:fresh:workflow');
  expect(useAgentConversationStore.getState().currentId).toBe('conv-1');
});
