import { ActivePrint } from './agent-chat/active-print';
import { photoAttachments } from '@/features/ai-assistant/attachments';
import { AssistantMenu } from './assistant-menu';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { EmptyState } from '@/components/self-ui/empty-state';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Layers, Server, MessageCircle, ChevronRight } from '@/constants/icons';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { createPortalAgent, resetAgentShell } from '@/features/agent/agent';
import { shellAttachments } from '@/features/agent/uploads';
import {
  conversationIdeas,
  conversationOrigin,
  conversationTarget,
  nextConversationId,
  type AgentTarget,
} from '@/features/ai-assistant/agent-context';
import { createAssetAgent } from '@/features/ai-assistant/asset-context';
import {
  AGENT_SCOPE,
  availableConversations,
  conversationTitle,
  hasActiveTurn,
} from '@/features/ai-assistant/conversations';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { useAgentConversationStore } from '@/features/ai-assistant/stores/agent-conversation-store';
import { useConversationRead } from '@/features/ai-assistant/stores/use-conversation-read';
import { useChatSessionStore, type ChatSessionData } from '@/features/ai-assistant/stores/chat-session-store';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { showToast } from '@/utils/toast';
import { generateUUID } from '@/utils/uuid';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useRouter } from 'expo-router';
import { useRef, useState, type ReactNode, createContext, type RefObject } from 'react';
import { Keyboard, View } from 'react-native';
import { AgentChat, type AgentChatRef, type ConversationState } from './agent-chat/agent-chat';
import { PortalThread } from './agent-chat/portal-choice';
import { AssetSource } from './asset-source';
import { ConversationHistory } from './conversation-history';
import { ConversationReadState } from './conversation-read-state';

type PageProps = {
  origin?: string;
  conversationId?: string;
  onClose?: () => void;
  onOpenSettings?: () => void;
  onOpenDraft?: (assetId: string) => void;
};
export const WorkflowChatHandle = createContext<RefObject<AgentChatRef | null> | null>(null);
interface Workspace {
  scope: string;
  title: string;
  render: (id: string, report: (state: ConversationState) => void) => ReactNode;
  forget: (id: string) => void;
}
type Removal = { id: string; session?: ChatSessionData; title?: string; clear?: boolean };

const saved = (scope: string, id: string) => useChatSessionStore.getState().sessions[`${scope}:${id}`];
const running = (scope: string, id: string) => hasActiveTurn(useAgentActivityStore.getState().runs, scope, id);
const exists = (scope: string, id: string) => !!saved(scope, id)?.messages.length || running(scope, id);

function firstThread(scope: string, { origin, conversationId }: PageProps) {
  if (conversationId) return exists(scope, conversationId) ? conversationId : undefined;
  const selected = useAgentConversationStore.getState().currentId;
  if (!origin) return selected;
  if (scope === AGENT_SCOPE && conversationOrigin(selected) === origin && exists(scope, selected)) return selected;
  return (
    availableConversations(
      useChatSessionStore.getState().sessions,
      useAgentActivityStore.getState().runs,
      origin,
      scope,
    )[0]?.id ?? origin
  );
}

export function AgentPage(props: PageProps) {
  const read = useConversationRead();
  const frame = useFloatingBar();
  const router = useRouter();
  const close = props.onClose ?? (() => (router.canGoBack() ? router.back() : router.replace('/')));
  if (read !== 'ready')
    return (
      <FloatingBarPage frame={frame} bar={<AppBar title="Assistant" showBack centerTitle onBack={close} />}>
        <ConversationReadState failed={read === 'failed'} />
      </FloatingBarPage>
    );
  return <ConversationPage {...props} onClose={close} />;
}

export function ConversationPage(props: PageProps & { onClose: () => void; workspace?: Workspace }) {
  const { workspace } = props;
  const scope = workspace?.scope ?? AGENT_SCOPE;
  const { origin, onClose, onOpenSettings, onOpenDraft } = props;
  const frame = useFloatingBar();
  const router = useRouter();
  const chat = useRef<AgentChatRef>(null);
  const history = useRef<BottomSheetModal>(null);
  const [id, setId] = useState(() => firstThread(scope, props));
  const [state, setState] = useState<ConversationState>({ hasMessages: false, isBusy: false });
  const [reset, setReset] = useState(false);
  const [removal, setRemoval] = useState<Removal>();
  const target = id && !workspace ? conversationTarget(id) : undefined;
  const lostServer = useServersStore(
    (s) =>
      target?.kind === 'server' &&
      !s.servers.some((server) => server.id === target.id && server.tokenSlot === target.destination),
  );
  const lostEnvironment = useEnvironmentStore(
    (s) => target?.kind === 'environment' && !s.environments.some((env) => env.id === target.id),
  );
  const lostAsset = useMediaStore((s) => target?.kind === 'asset' && !s.assets.some((asset) => asset.id === target.id));
  const retired = !!(lostServer || lostEnvironment || lostAsset);
  const isResult = target?.kind === 'asset';
  const anyRunning = useAgentActivityStore((s) => Object.keys(s.runs).length > 0);
  const canAct = !!id && state.hasMessages && !state.isBusy;
  const canClear = !!id && !state.isBusy && (state.hasMessages || state.dirty);
  const showHistory = () => {
    Keyboard.dismiss();
    history.current?.present();
  };
  const choose = (requested: string | null) => {
    if (requested !== null && (!exists(scope, requested) || (origin && conversationOrigin(requested) !== origin))) {
      showToast.info('Conversation no longer available');
      return;
    }
    const next =
      requested ??
      (workspace ? `thread:${generateUUID()}:${origin}` : nextConversationId(origin ?? '', generateUUID()));
    if (next === id) return;
    setState({ hasMessages: false, isBusy: false });
    setId(next);
    if (!workspace) useAgentConversationStore.getState().open(next);
  };
  const requestRemoval = (key: string, clear = false) => {
    const session = saved(scope, key);
    if (running(scope, key) || (!session?.messages.length && (key !== id || !(clear ? canClear : canAct)))) return;
    const title = session?.checkpoint?.title ?? (session ? conversationTitle(session.messages) : state.title);
    setRemoval({ id: key, session, title, clear });
  };
  const remove = () => {
    setRemoval(undefined);
    if (!removal) return;
    const key = removal.id;
    if (
      saved(scope, key) !== removal.session ||
      running(scope, key) ||
      (key === id && !(removal.clear ? canClear : canAct))
    ) {
      showToast.info('Conversation changed. Review it before deleting.');
      return;
    }
    if (key === id) chat.current?.clearChat();
    else {
      workspace?.forget(key);
      useAgentConversationStore.getState().remove(key, scope);
    }
    if (!removal.clear && key === id) choose(null);
  };
  const welcome = isResult
    ? 'What would you change?'
    : target?.kind === 'server'
      ? 'What should I check?'
      : target?.kind === 'environment'
        ? 'What should we update?'
        : target?.kind === 'create-environment'
          ? 'Create an environment'
          : target?.kind === 'connect'
            ? 'How do you want to connect?'
            : 'How can I help?';
  const bar = id ? (
    <AssistantMenu
      key={id}
      onClose={onClose}
      onHistory={showHistory}
      onNew={() => choose(null)}
      onSettings={onOpenSettings ?? (() => router.push('/settings/ai-assistant'))}
      onCompact={canAct && !retired ? () => chat.current?.compact() : undefined}
      allowSandbox={!workspace && !isResult}
      onReset={!state.isBusy && !anyRunning ? () => setReset(true) : undefined}
      onClear={canClear ? () => requestRemoval(id, true) : undefined}
      onDelete={canAct ? () => requestRemoval(id) : undefined}
    />
  ) : (
    <AppBar title="Assistant" showBack centerTitle onBack={onClose} />
  );
  const content = (
    <>
      <BottomSheetProvider isInSheet={false}>
        {id ? (
          workspace ? (
            <WorkflowChatHandle.Provider value={chat}>{workspace.render(id, setState)}</WorkflowChatHandle.Provider>
          ) : (
            <PortalThread.Provider value={isResult || retired ? undefined : id}>
              <ActivePrint.Provider value={isResult ? target.id : undefined}>
                <AgentChat
                  readOnly={retired}
                  key={id}
                  ref={chat}
                  testID="agent-chat"
                  session={{ scope: AGENT_SCOPE, id }}
                  createAgent={isResult ? createAssetAgent : createPortalAgent}
                  source={
                    retired ? (
                      <Copy muted size="label">
                        This item is no longer available. You can still read the conversation.
                      </Copy>
                    ) : isResult ? (
                      <AssetSource assetId={target.id} onOpenDraft={onOpenDraft} />
                    ) : target ? (
                      <ObjectSource target={target} />
                    ) : undefined
                  }
                  onOpenSettings={onOpenSettings}
                  welcome={{
                    title: welcome,
                    testID: 'agent-empty',
                    ideas: conversationIdeas(target),
                    description:
                      target?.kind === 'create-environment'
                        ? 'Describe the models, extensions and workflows you want to reuse.'
                        : undefined,
                  }}
                  setupHint="Choose a provider and model to start a conversation."
                  placeholder="Ask assistant…"
                  surface="paper"
                  attachments={isResult ? photoAttachments : shellAttachments}
                  floatingTop={frame.floating.top}
                  onConversationStateChange={setState}
                />
              </ActivePrint.Provider>
            </PortalThread.Provider>
          )
        ) : (
          <EmptyState
            align="center"
            icon={MessageCircle}
            title="Conversation no longer available"
            action={
              <Action kind="primary" onPress={showHistory}>
                Conversations
              </Action>
            }
          >
            Choose a different conversation.
          </EmptyState>
        )}
      </BottomSheetProvider>
      <ConversationHistory
        sheet={history}
        scope={scope}
        source={workspace?.title}
        origin={origin}
        current={id ?? ''}
        onChoose={choose}
        onDelete={requestRemoval}
      />
      <ConfirmDialog
        isOpen={reset}
        destructive
        title="Reset sandbox?"
        description="Delete the files and variables in the assistant’s sandbox. Conversations stay."
        confirmText="Reset sandbox"
        onClose={() => setReset(false)}
        onConfirm={() => {
          setReset(false);
          if (Object.keys(useAgentActivityStore.getState().runs).length)
            return showToast.info('Wait for the assistant to finish');
          resetAgentShell();
          showToast.success('Sandbox reset');
        }}
      />
      <ConfirmDialog
        isOpen={!!removal}
        destructive
        title={removal?.clear ? 'Clear conversation?' : 'Delete this conversation?'}
        description={
          removal?.clear
            ? 'Messages and unsent attachments in this conversation will be removed.'
            : `${removal?.title ? `“${removal.title}” ` : ''}Its messages and waiting notes are removed from this device. Files in the assistant’s sandbox stay.`
        }
        confirmText={removal?.clear ? 'Clear' : 'Delete conversation'}
        onClose={() => setRemoval(undefined)}
        onConfirm={remove}
      />
    </>
  );
  return workspace ? (
    <>
      {bar}
      {content}
    </>
  ) : (
    <FloatingBarPage frame={frame} bar={bar}>
      {content}
    </FloatingBarPage>
  );
}

function ObjectSource({ target }: { target: AgentTarget }) {
  const c = useDesign();
  const router = useRouter();
  const server = useServersStore((s) =>
    target.kind === 'server'
      ? s.servers.find((item) => item.id === target.id && item.tokenSlot === target.destination)
      : undefined,
  );
  const env = useEnvironmentStore((s) =>
    target.kind === 'environment' ? s.environments.find((item) => item.id === target.id) : undefined,
  );
  const item = server ?? env;
  if (!item) return null;
  const Icon = server ? Server : Layers;
  return (
    <PressSurface
      accessibilityRole="button"
      testID="assistant-context"
      accessibilityLabel={item.name}
      radius={t.radius.panel}
      onPress={() => {
        if (server) {
          if (!useServersStore.getState().servers.some((s) => s.id === server.id && s.tokenSlot === server.tokenSlot))
            return;
          router.push({ pathname: '/workflow/[serverId]', params: { serverId: server.id } });
        } else if (env && useEnvironmentStore.getState().environments.some((e) => e.id === env.id))
          router.push({ pathname: '/templates/[id]', params: { id: env.id } });
      }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.field,
        backgroundColor: c.card,
        borderRadius: t.radius.panel,
        paddingHorizontal: t.layout.inset,
        paddingVertical: t.layout.rowY,
        minHeight: t.height.action + t.layout.inset,
      }}
    >
      <Icon size={t.icon.control} color={c.secondary} strokeWidth={iconStroke(t.icon.control)} />
      <View style={{ flex: 1, gap: t.layout.label }}>
        <Copy numberOfLines={2} style={{ fontFamily: t.font.semibold }}>
          {item.name}
        </Copy>
        <Copy muted size="metadata">
          {server ? 'Connection' : 'Environment'}
        </Copy>
      </View>
      <ChevronRight size={t.icon.medium} color={c.secondary} />
    </PressSurface>
  );
}
