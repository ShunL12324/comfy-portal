import { AdaptiveScrollView, SheetDetentSpacer } from '@/components/self-ui/adaptive-sheet-components';
import { Sheet } from '@/components/ui/design-system/overlays';
import { EmptyState } from '@/components/self-ui/empty-state';
import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { View } from '@/components/ui/view';
import { designTokens as t } from '@/constants/design-tokens';
import { Bot, Settings } from '@/constants/icons';
import type { Attachment, AttachmentHost } from '@/features/ai-assistant/attachments';
import { chatRuntime, isConfigError, type ChatHost, type ChatSession } from '@/features/ai-assistant/chat-runtime';
import { conversationTitle } from '@/features/ai-assistant/conversations';
import { useAIConfigured } from '@/features/ai-assistant/stores/ai-assistant-store';
import { selectDelivered, useChatInboxStore } from '@/features/ai-assistant/stores/chat-inbox-store';
import { providerStatusMessage } from '@/features/ai-assistant/provider-error';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import { splitTurn } from '@/features/ai-assistant/steering';
import { EdgeFade } from '@/components/ui/design-system/edge-fade';
import { floatingSurfaces } from '@/components/ui/design-system/glass';
import { useChat } from '@ai-sdk/react';
import { KeyboardChatScrollView, KeyboardStickyView } from 'react-native-keyboard-controller';
import { useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useRouter } from 'expo-router';
import {
  forwardRef,
  Fragment,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { ScrollView } from 'react-native';
import { ChatWelcome, RequestIdeas, type Welcome } from './chat-welcome';
import { ChatInput, type ChatInputHandle } from './chat-input';
import { ChatMessageBubble, CompactionNotice } from './chat-message-bubble';
import { KeyAnswerContext } from '@/features/keys/components/key-needed-card';

export interface AgentChatRef {
  clearChat: () => void;
  hasMessages: () => boolean;
  /** Summarise the conversation now (as `/compact [focus]` does). */
  compact: (focus?: string) => void;
}

export interface ConversationState {
  hasMessages: boolean;
  isBusy: boolean;
  dirty?: boolean;
  title?: string;
}
export interface AgentChatProps {
  /** A retired target can display its transcript but cannot accept another request. */
  readOnly?: boolean;
  /** Where the transcript is saved: one conversation per (scope, id). */
  session: ChatSession;
  /**
   * Builds the agent (a ToolLoopAgent) for the configured provider; pass
   * `hooks.prepareStep` on to the agent. Typed loosely: each host's agent
   * carries its own tool types, which the transport doesn't need to know.
   */
  createAgent: ChatHost['createAgent'];
  welcome: Welcome;
  /** Shown before a provider is set up: what the agent would do. */
  setupHint: string;
  source?: ReactNode;
  onOpenSettings?: () => void;
  placeholder?: string;
  /** Runs with Clear chat, e.g. to drop an undo stack. */
  onClear?: () => void;
  /** `title` comes from the live transcript (see conversationTitle), so a first turn has one before it is saved. */
  onConversationStateChange?: (state: ConversationState) => void;
  /** The page behind the transcript and composer: the run panel's workspace, or plain paper on the Agent screen. */
  surface?: 'workspace' | 'paper';
  /** Hand the composer to the host instead of rendering it under the messages. */
  onComposerChange?: (composer: ReactNode) => void;
  /** False when the host already keeps the composer clear of the home indicator. */
  composerSafeArea?: boolean;
  /** Lets you attach photos and files, and says how they reach the agent. */
  attachments?: AttachmentHost;
  /**
   * The messages fill the screen and the composer floats over them, moving
   * with the keyboard; the value is the height of the host's own bar floating
   * over the top, which the messages scroll under.
   */
  floatingTop?: number;
  testID?: string;
}

/**
 * A conversation with an agent: transcript, streaming, tool cards, errors and
 * the composer. Hosts supply the agent (its instructions and tools); the run
 * page's workflow assistant and the Agent screen both use this. The turn
 * itself runs in the conversation's chat runtime, so it carries on when this
 * view unmounts.
 */
export const AgentChat = forwardRef<AgentChatRef, AgentChatProps>(
  (
    {
      session,
      createAgent,
      welcome,
      setupHint,
      source,
      readOnly = false,
      onOpenSettings,
      placeholder,
      onClear,
      onConversationStateChange,
      surface = 'workspace',
      onComposerChange,
      composerSafeArea = true,
      attachments,
      floatingTop,
      testID,
    },
    ref,
  ) => {
    const { scope, id } = session;
    const sessionKey = `${scope}:${id}`;
    const connected = useAIConfigured();
    const configured = connected && !readOnly;
    const gutter = usePageGutter();
    const [draft, setDraft] = useState({ dirty: false, uploading: false });
    const updateDraft = useCallback(
      (dirty: boolean, uploading: boolean) =>
        setDraft((before) =>
          before.dirty === dirty && before.uploading === uploading ? before : { dirty, uploading },
        ),
      [],
    );
    const scrollViewRef = useRef<ScrollView>(null);
    const router = useRouter();
    const openSettings = onOpenSettings ?? (() => router.push('/settings/ai-assistant'));
    const c = useDesign();

    const runtime = useMemo(
      () => chatRuntime({ scope, id }, { createAgent, attachments }),
      [scope, id, createAgent, attachments],
    );
    useEffect(() => runtime.retain(), [runtime]);
    const [existing] = useState(() => new Set(runtime.chat.messages.map((message) => message.id)));
    const interruption = useChatSessionStore((s) => s.sessions[sessionKey]?.interruption);
    const providerConfigError = useSyncExternalStore(runtime.subscribe, () => runtime.providerConfigError);

    // Notes the user sends during a turn wait in the inbox and go in before
    // the agent's next step; the transcript shows each where it went in.
    const deliveries = useChatInboxStore(selectDelivered(sessionKey));
    const turnEnd = useChatInboxStore(useCallback((state) => state.ended[sessionKey], [sessionKey]));
    const checkpoint = useChatSessionStore(
      useCallback((state) => state.sessions[sessionKey]?.checkpoint, [sessionKey]),
    );
    const compacting = useChatInboxStore(useCallback((state) => !!state.compacting[sessionKey], [sessionKey]));

    const inputRef = useRef<ChatInputHandle>(null);
    // Floating: the composer's height is the room the messages keep at their end, and with the
    // keyboard up it drops by the home indicator's room, which the keyboard covers.
    const composerHeight = useSharedValue(0);
    const insets = useSafeAreaInsets();
    const composerDrop = Math.max(insets.bottom - t.layout.related, 0);
    const [ideasOpen, setIdeasOpen] = useState(false);
    const showIdeas = useCallback(() => setIdeasOpen(true), []);
    const sendExample = (text: string) => {
      setIdeasOpen(false);
      if (configured && !runtime.busy) void runtime.send(text);
    };
    useEffect(
      () => (configured ? runtime.attachComposer((text) => inputRef.current?.restore(text)) : undefined),
      [runtime, configured],
    );
    useEffect(() => {
      if (!configured) composerHeight.set(0);
    }, [configured, composerHeight]);

    // A token per render re-renders the whole transcript dozens of times a
    // second; on a long agent run that pegs the JS thread. Batch updates.
    const { messages, status, error } = useChat({ chat: runtime.chat, throttle: 100 });

    const isBusy = status === 'submitted' || status === 'streaming';
    // The first user message names the conversation; it only changes when that one does.
    // A compacted conversation keeps the title its first message gave it, after that message is gone.
    const firstMessage = messages.find((message) => message.role === 'user');
    const title = useMemo(
      () => checkpoint?.title ?? (firstMessage ? conversationTitle([firstMessage]) : undefined),
      [checkpoint?.title, firstMessage],
    );
    // Notes show where they went in, while the turn runs and in the moment
    // before the settled transcript replaces it.
    const transcript = useMemo(
      () => turnEnd?.messages ?? splitTurn(messages, deliveries),
      [turnEnd, messages, deliveries],
    );

    useEffect(() => {
      onConversationStateChange?.({
        hasMessages: messages.length > 0,
        isBusy: isBusy || compacting || draft.uploading,
        title,
        dirty: draft.dirty,
      });
    }, [isBusy, compacting, draft, messages.length, title, onConversationStateChange]);

    const handleClearChat = useCallback(() => {
      inputRef.current?.discardAttachments();
      runtime.clear();
      onClear?.();
    }, [runtime, onClear]);

    useImperativeHandle(ref, () => ({
      clearChat: handleClearChat,
      hasMessages: () => messages.length > 0,
      compact: (focus) => {
        if (!isBusy) void runtime.compactNow(focus);
      },
    }));

    // Auto-scroll as content streams in
    useEffect(() => {
      if (messages.length > 0) {
        const timer = setTimeout(() => {
          // An animated scroll per streamed batch stacks animations; jump while streaming.
          scrollViewRef.current?.scrollToEnd?.({ animated: status !== 'streaming' });
        }, 100);
        return () => clearTimeout(timer);
      }
    }, [messages, status]);

    const handleSend = useCallback((text: string, picked: Attachment[] = []) => runtime.send(text, picked), [runtime]);
    const handleQueue = useCallback((text: string) => runtime.queue(text), [runtime]);
    // A "key needed" card's answer ("RunPod key: added"): a note during a turn, else the next message.
    const answerKey = useCallback((text: string) => void runtime.send(text), [runtime]);
    const handleStopAndSend = useCallback((text: string) => runtime.stopAndSend(text), [runtime]);
    const stop = runtime.stop;

    const composer = useMemo(
      () =>
        configured ? (
          <ChatInput
            ref={inputRef}
            onDraftChange={updateDraft}
            onSend={handleSend}
            onShowIdeas={showIdeas}
            onQueue={handleQueue}
            onStopAndSend={handleStopAndSend}
            isBusy={isBusy}
            onStop={stop}
            placeholder={placeholder}
            inboxKey={sessionKey}
            safeArea={composerSafeArea}
            surface={surface}
            attachments={!!attachments}
            photosOnly={attachments?.photosOnly}
            floating={floatingTop !== undefined}
          />
        ) : null,
      [
        configured,
        handleSend,
        updateDraft,
        showIdeas,
        handleQueue,
        handleStopAndSend,
        isBusy,
        stop,
        placeholder,
        sessionKey,
        composerSafeArea,
        surface,
        attachments,
        floatingTop,
      ],
    );
    useEffect(() => {
      onComposerChange?.(composer);
      return () => onComposerChange?.(null);
    }, [composer, onComposerChange]);

    const failureStatus = interruption?.kind === 'error' ? interruption.status : undefined;
    const setupRequired =
      providerConfigError ||
      isConfigError(error) ||
      failureStatus === 401 ||
      failureStatus === 403 ||
      failureStatus === 404;
    const content = (
      <KeyAnswerContext.Provider value={answerKey}>
        <Sheet title="Try a request" open={ideasOpen && configured && !isBusy} onClose={() => setIdeasOpen(false)}>
          <RequestIdeas ideas={welcome.ideas} onSend={sendExample} />
        </Sheet>
        {source}
        {!connected && !readOnly && <NotConfiguredView hint={setupHint} onOpen={openSettings} />}
        {transcript.length === 0
          ? configured && <ChatWelcome welcome={welcome} onSend={sendExample} hasSource={!!source} />
          : transcript.map((message, index) => (
              <Fragment key={message.id}>
                {message.id === checkpoint?.keepFrom && <CompactionNotice checkpoint={checkpoint} />}
                <ChatMessageBubble
                  message={message}
                  entering={!existing.has(message.id)}
                  streaming={status === 'streaming' && index === transcript.length - 1}
                />
              </Fragment>
            ))}
        {(status === 'submitted' || compacting) && (
          <TypingIndicator label={compacting ? 'Compacting context…' : 'Thinking…'} />
        )}
        {!isBusy && !compacting && interruption?.kind === 'stopped' && (
          <Copy size="label" muted accessibilityLiveRegion="polite">
            Stopped
          </Copy>
        )}
        {!isBusy && !compacting && interruption?.kind !== 'stopped' && (error || interruption) && (
          <ErrorNotice
            message={
              interruption?.kind === 'timeout'
                ? 'Stopped after 90 seconds without a response.'
                : interruption?.kind === 'overflow'
                  ? 'This conversation is still too long. Try a shorter message or a larger model.'
                  : (providerStatusMessage(failureStatus) ??
                    'The response was interrupted. Check your connection and try again.')
            }
            retry={configured && !setupRequired ? () => runtime.retry() : undefined}
            onOpenSettings={setupRequired ? openSettings : undefined}
          />
        )}
      </KeyAnswerContext.Provider>
    );
    const contentStyle = {
      paddingHorizontal: gutter,
      paddingTop: (floatingTop ?? 0) + t.navigation.contentGap,
      paddingBottom: t.layout.related,
      gap: t.chat.messageGap,
      // The sticky composer already adds a bottom inset. Stretching a short
      // transcript through it makes scrollToEnd push its source out of view.
      flexGrow: floatingTop === undefined || !configured ? 1 : 0,
    };

    if (floatingTop !== undefined)
      return (
        <View testID={testID} style={{ flex: 1, backgroundColor: c[surface] }}>
          <KeyboardChatScrollView
            ref={scrollViewRef as never}
            testID="agent-chat-messages"
            style={{ flex: 1 }}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            // As ChatGPT: the keyboard lifts the messages only when the latest is in view.
            keyboardLiftBehavior="whenAtEnd"
            offset={composerDrop}
            extraContentPadding={composerHeight}
            contentContainerStyle={contentStyle}
          >
            {content}
          </KeyboardChatScrollView>
          {/* Over the messages' bottom edge; with the keyboard up, the home indicator's room goes. */}
          {configured && (
            <KeyboardStickyView
              offset={{ opened: composerDrop }}
              style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
              onLayout={(event) => composerHeight.set(event.nativeEvent.layout.height)}
            >
              {/* Over glass the messages may show through the box; the fade then only settles the home indicator. */}
              <EdgeFade edge="bottom" color={c[surface]} solid={floatingSurfaces ? 0.15 : 0.4} />
              {composer}
            </KeyboardStickyView>
          )}
        </View>
      );

    return (
      <View testID={testID} style={{ flex: 1, backgroundColor: c[surface] }}>
        <AdaptiveScrollView
          ref={scrollViewRef as any}
          testID="agent-chat-messages"
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          enableFooterMarginAdjustment={!!onComposerChange}
          contentContainerStyle={contentStyle}
        >
          {content}
          {/* In the Run panel, below a lower detent the reply's end would lie under the window. */}
          <SheetDetentSpacer />
        </AdaptiveScrollView>

        {!onComposerChange && composer}
      </View>
    );
  },
);

AgentChat.displayName = 'AgentChat';

function NotConfiguredView({ hint, onOpen }: { hint: string; onOpen: () => void }) {
  return (
    <EmptyState
      align="center"
      icon={Bot}
      title="Connect an AI provider"
      action={
        <Action kind="primary" onPress={onOpen}>
          Set up AI
        </Action>
      }
    >
      {hint}
    </EmptyState>
  );
}
function ErrorNotice({
  message,
  retry,
  onOpenSettings,
}: {
  message: string;
  retry?: () => void;
  onOpenSettings?: () => void;
}) {
  const c = useDesign();
  return (
    <View
      accessibilityRole="alert"
      style={{
        backgroundColor: c.well,
        borderRadius: t.radius.panel,
        borderWidth: 1,
        borderColor: c.line,
        padding: t.layout.rowX,
        gap: t.layout.related,
      }}
    >
      <Copy size="label" style={{ color: c.danger }}>
        {message}
      </Copy>
      {(onOpenSettings || retry) && (
        <Row style={{ flexWrap: 'wrap', gap: t.layout.related }}>
          {onOpenSettings && (
            <Action kind="secondary" small icon={Settings} onPress={onOpenSettings}>
              AI settings
            </Action>
          )}
          {retry && (
            <Action kind="primary" small onPress={retry}>
              Retry
            </Action>
          )}
        </Row>
      )}
    </View>
  );
}
function TypingIndicator({ label }: { label: string }) {
  return (
    <Row style={{ paddingVertical: t.layout.label, gap: t.layout.related }}>
      <RotatingSpinner size="sm" />
      <Copy muted size="label">
        {label}
      </Copy>
    </Row>
  );
}
