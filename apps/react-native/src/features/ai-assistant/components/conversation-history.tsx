import { tallSheetHeight } from '@/components/ui/design-system/overlay-rules';
import { workTitle } from '@/features/generation/utils/result-labels';
import { conversationTarget } from '@/features/ai-assistant/agent-context';
import { useServersStore } from '@/features/server/stores/server-store';
import { displayAddress } from '@/features/server/utils/connection-form';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { usePageGutter } from '@/hooks/use-device-layout';
import { AdaptiveFlatList } from '@/components/self-ui/adaptive-sheet-components';
import { ThemedBottomSheetModal } from '@/components/self-ui/themed-bottom-sheet-modal';
import { SheetHeader } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { SearchField, SearchNoMatch } from '@/components/ui/design-system/search-field';
import { designTokens as t } from '@/constants/design-tokens';
import { Plus, Trash2 } from '@/constants/icons';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import {
  availableConversations,
  AGENT_SCOPE,
  hasActiveTurn,
  type ConversationSummary,
} from '@/features/ai-assistant/conversations';
import { useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { useChatSessionStore } from '@/features/ai-assistant/stores/chat-session-store';
import type { BottomSheetModal } from '@gorhom/bottom-sheet';
import { useMemo, useRef, useState, type RefObject } from 'react';
import { Keyboard, View, useWindowDimensions, type FlatList } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type HistoryEntry = ConversationSummary & { source?: string; position?: string };
type Props = {
  sheet: RefObject<BottomSheetModal | null>;
  origin?: string;
  scope?: string;
  source?: string;
  current: string;
  onChoose: (id: string | null) => void;
  onDelete: (id: string) => void;
};

/** Apply the choice after dismissal so opening another conversation never tears down a moving sheet.
 * An upward drag followed by a cancelled downward swipe does not select anything. */
export function ConversationHistory({ sheet, onChoose, ...props }: Props) {
  const { height } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const snapPoints = useMemo(() => [tallSheetHeight(height, top)], [height, top]);
  const choice = useRef<string | null | undefined>(undefined);
  const close = () => {
    Keyboard.dismiss();
    sheet.current?.dismiss();
  };
  const choose = (id: string | null) => {
    if (choice.current !== undefined) return;
    choice.current = id;
    close();
  };
  return (
    <ThemedBottomSheetModal
      ref={sheet}
      index={0}
      snapPoints={snapPoints}
      stackBehavior="push"
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      enableDynamicSizing={false}
      enablePanDownToClose
      onDismiss={() => {
        const next = choice.current;
        choice.current = undefined;
        if (next !== undefined) onChoose(next);
      }}
    >
      <BottomSheetProvider isInSheet>
        <HistoryList {...props} onChoose={choose} onClose={close} />
      </BottomSheetProvider>
    </ThemedBottomSheetModal>
  );
}

function HistoryList({
  origin,
  current,
  onChoose,
  onDelete,
  onClose,
  scope = AGENT_SCOPE,
  source,
}: Omit<Props, 'sheet'> & { onClose: () => void }) {
  const c = useDesign();
  const insets = useSafeAreaInsets();
  const sessions = useChatSessionStore((s) => s.sessions);
  const runs = useAgentActivityStore((s) => s.runs);
  const [query, setQuery] = useState('');
  const list = useRef<FlatList<HistoryEntry>>(null);
  const gutter = usePageGutter();
  const servers = useServersStore((s) => s.servers);
  const environments = useEnvironmentStore((s) => s.environments);
  const assets = useMediaStore((s) => s.assets);
  const rows = useMemo(() => {
    const conversations = availableConversations(sessions, runs, origin, scope);
    const totals = new Map<string, number>(),
      seen = new Map<string, number>();
    const needle = query.trim().toLowerCase();
    for (const item of conversations) totals.set(item.title, (totals.get(item.title) ?? 0) + 1);
    return conversations.flatMap((item) => {
      const total = totals.get(item.title) ?? 1;
      const number = (seen.get(item.title) ?? 0) + 1;
      seen.set(item.title, number);
      const target = scope === AGENT_SCOPE ? conversationTarget(item.id) : undefined;
      const detail = () => {
        if (target?.kind === 'server') {
          const server = servers.find((s) => s.id === target.id && s.tokenSlot === target.destination);
          if (server) return total > 1 ? server.name + ' · ' + displayAddress(server) : server.name;
        }
        if (target?.kind === 'environment') return environments.find((e) => e.id === target.id)?.name;
        if (target?.kind === 'asset') {
          const media = assets.find((a) => a.id === target.id);
          return workTitle(media?.metadata) || media?.metadata.producedBy?.workflowName;
        }
        if (target?.kind === 'connect') return 'Connection guide';
        if (target?.kind === 'create-environment') return 'Environments';
        return source;
      };
      const name = detail();
      const position = total > 1 ? `${number} of ${total}` : undefined;
      if (
        needle &&
        ![item.title, name, position].some((text) => text?.toLowerCase().includes(needle)) &&
        !sessions[`${scope}:${item.id}`]?.messages.some((message) =>
          message.parts.some((part) => part.type === 'text' && part.text.toLowerCase().includes(needle)),
        )
      )
        return [];
      return [{ ...item, source: name, position }];
    });
  }, [sessions, runs, scope, origin, query, servers, environments, assets, source]);
  function search(value: string) {
    setQuery(value);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }
  return (
    <View style={{ flex: 1, paddingHorizontal: gutter }}>
      <View style={{ gap: t.layout.field, paddingVertical: t.layout.inset }}>
        <SheetHeader title="Conversations" onClose={onClose} />
        <SearchField label="Search conversations" value={query} onChange={search} />
      </View>
      <AdaptiveFlatList
        ref={list}
        testID="conversation-list"
        style={{ flex: 1 }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        data={rows}
        keyExtractor={(item: HistoryEntry) => item.id}
        ListEmptyComponent={
          query.trim() ? (
            <SearchNoMatch things="conversations" query={query} onClear={() => search('')} />
          ) : (
            <Copy muted style={{ paddingTop: t.layout.section, textAlign: 'center' }}>
              No conversations yet
            </Copy>
          )
        }
        renderItem={({ item }: { item: HistoryEntry }) => {
          const running = hasActiveTurn(runs, scope, item.id);
          const label = [item.title, item.source, item.position, running ? 'Running' : undefined]
            .filter(Boolean)
            .join(', ');
          return (
            <View>
              <Row style={{ gap: t.layout.related, borderBottomColor: c.line, borderBottomWidth: 1 }}>
                <PressSurface
                  testID={`conversation-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: current === item.id }}
                  onPress={() => onChoose(item.id)}
                  onLongPress={running ? undefined : () => onDelete(item.id)}
                  feedback="row"
                  outerStyle={{ flex: 1, minWidth: 0 }}
                  style={{
                    minHeight: t.height.action + t.layout.label,
                    paddingVertical: t.layout.rowY,
                    justifyContent: 'center',
                    gap: t.layout.label,
                  }}
                >
                  <Copy numberOfLines={2} style={{ fontFamily: current === item.id ? t.font.semibold : t.font.sans }}>
                    {item.title}
                  </Copy>
                  <Copy muted size="metadata" numberOfLines={2}>
                    {[
                      running ? 'Running' : undefined,
                      item.source || (!item.position ? 'Earlier conversation' : undefined),
                      item.position,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Copy>
                </PressSurface>
                <Action
                  testID={`conversation-delete-${item.id}`}
                  kind="text"
                  icon={Trash2}
                  label={`Delete conversation, ${label}`}
                  disabled={running}
                  onPress={() => {
                    Keyboard.dismiss();
                    onDelete(item.id);
                  }}
                />
              </Row>
            </View>
          );
        }}
      />
      <View style={{ paddingTop: t.layout.field, paddingBottom: Math.max(insets.bottom, t.layout.inset) }}>
        <Action testID="conversation-new" kind="primary" icon={Plus} onPress={() => onChoose(null)}>
          New conversation
        </Action>
      </View>
    </View>
  );
}
