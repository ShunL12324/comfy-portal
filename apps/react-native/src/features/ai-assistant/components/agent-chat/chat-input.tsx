import { AdaptiveTextInput } from '@/components/self-ui/adaptive-sheet-components';
import { MenuAction } from '@/components/ui/design-system/popover-menu';
import { Sheet } from '@/components/ui/design-system/overlays';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import {
  ArrowUp,
  Camera,
  ChevronDown,
  Clock,
  Sparkles,
  AlertCircle,
  Folder,
  ImageIcon,
  Images,
  Plus,
  Square,
  X,
} from '@/constants/icons';
import {
  fromGallery,
  MAX_ATTACHMENTS,
  pickFiles,
  pickPhotos,
  takePhoto,
  type Attachment,
  type TrackCopy,
} from '@/features/ai-assistant/attachments';
import { AttachmentDraft } from '@/features/ai-assistant/attachment-draft';
import { selectPending, useChatInboxStore, type PendingMessage } from '@/features/ai-assistant/stores/chat-inbox-store';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { showToast } from '@/utils/toast';
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Keyboard, Platform, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AttachmentTray } from './attachment-tiles';
import { GalleryPickerSheet } from './gallery-picker-sheet';

export interface ChatInputHandle {
  /** Explicitly clearing a conversation can leave its composer mounted. */
  discardAttachments: () => void;
  /** Put text back in the field, ahead of any draft (pending notes after a stop). */
  restore: (text: string) => void;
}

interface ChatInputProps {
  /**
   * Idle: start a turn, with what was attached. During one: a note the agent
   * reads before its next step (text only; attachments wait for the next turn).
   */
  onSend: (message: string, attachments: Attachment[]) => Promise<boolean>;
  onShowIdeas: () => void;
  /** During a turn: send this as the next turn instead. */
  onQueue?: (message: string) => void;
  /** During a turn: stop it, then send this (with any notes still waiting). */
  onStopAndSend?: (message: string) => void;
  /** A turn is in flight. */
  isBusy?: boolean;
  onStop?: () => void;
  placeholder?: string;
  /**
   * Where messages written during a turn wait (chat-inbox-store); they are
   * listed above the field. Without one the field is locked during a turn.
   */
  inboxKey?: string;
  /** False when something below already clears the home indicator. */
  safeArea?: boolean;
  /** Matches the page the composer sits on (AgentChat `surface`). */
  surface?: 'workspace' | 'paper';
  /** Offer + for photos and files. */
  attachments?: boolean;
  photosOnly?: boolean;
  /** Floats over the messages: the host draws the backdrop. */
  floating?: boolean;
  onDraftChange?: (dirty: boolean, uploading: boolean) => void;
}

const joinNotes = (...texts: string[]) => texts.filter((text) => text.trim()).join('\n\n');

export const ChatInput = forwardRef<ChatInputHandle, ChatInputProps>(function ChatInput(
  {
    onSend,
    onShowIdeas,
    onQueue,
    onStopAndSend,
    isBusy = false,
    onStop,
    placeholder = 'Ask AI to adjust parameters…',
    inboxKey,
    safeArea = true,
    surface = 'workspace',
    photosOnly,
    attachments: attachable = false,
    floating = false,
    onDraftChange,
  },
  ref,
) {
  const [text, setText] = useState('');
  const sending = useRef(false);
  const [saving, setSaving] = useState(false);
  const [width, setWidth] = useState<number>();

  const [files, setFiles] = useState<Attachment[]>([]);
  const [draft, setDraft] = useState(() => new AttachmentDraft(setFiles));
  // Suspense disconnects layout effects when hiding a mounted screen. Its draft still belongs to it.
  useEffect(() => draft.mount(), [draft]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menu, setMenu] = useState<'attach' | 'timing'>();
  const afterClose = useRef<(() => void) | null>(null);
  const [failed, setFailed] = useState(false);
  const ask = (next: 'attach' | 'timing') => {
    if (afterClose.current) return;
    Keyboard.dismiss();
    setMenu(next);
    setMenuOpen(true);
  };
  const choose = (action: () => void) => {
    if (!menuOpen || afterClose.current) return;
    afterClose.current = action;
    setMenuOpen(false);
  };
  const finish = () => {
    const action = afterClose.current;
    afterClose.current = null;
    setMenu(undefined);
    if (draft.active && (menu === 'timing' ? isBusy : !isBusy)) action?.();
  };
  const [galleryOpen, setGalleryOpen] = useState(false);
  const galleryCount = useMediaStore((s) => s.assets.filter((asset) => asset.kind === 'image').length);
  const c = useDesign();
  const [focused, setFocused] = useState(false);
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bottomPadding = safeArea ? Math.max(insets.bottom, t.layout.related) : t.layout.related;
  const dirty = !!text.trim() || files.length > 0;
  useEffect(() => onDraftChange?.(dirty, saving), [dirty, saving, onDraftChange]);
  const pending = useChatInboxStore(selectPending(inboxKey ?? ''));

  useImperativeHandle(
    ref,
    () => ({
      restore: (restored) => setText((current) => joinNotes(restored, current)),
      discardAttachments: () => {
        if (!draft.active) return;
        setText('');
        draft.discard();
        setDraft(new AttachmentDraft(setFiles));
        setFiles([]);
        setGalleryOpen(false);
        setMenuOpen(false);
        afterClose.current = null;
        setFailed(false);
      },
    }),
    [draft],
  );

  const message = text.trim();
  // On a narrow split panel or with larger text, keep the whole first line for the field.
  const stacked = fontScale > 1.2 || (width !== undefined && width < (isBusy && attachable ? 380 : 312));

  const steerable = !!inboxKey;
  // Attachments start a turn; a note in the middle of one is text.
  const canSend = !saving && (isBusy ? steerable && message.length > 0 : message.length > 0 || files.length > 0);

  const submit = useCallback(
    async (how: 'send' | 'queue' | 'stop') => {
      setMenuOpen(false);
      if (!canSend || sending.current || !draft.active) return;
      sending.current = true;
      const attaching = !isBusy && files.length > 0;
      if (attaching) {
        setSaving(true);
        setFailed(false);
      }
      try {
        if (how === 'queue' && onQueue) onQueue(message);
        else if (how === 'stop' && onStopAndSend) onStopAndSend(message);
        else if (attaching) {
          if (!(await draft.send(files, () => onSend(message, files)))) {
            if (draft.active) setFailed(true);
            return;
          }
        } else if (!(await onSend(message, []))) return;
        if (draft.active) setText((current) => (current === text ? '' : current));
      } finally {
        sending.current = false;
        if (attaching) setSaving(false);
      }
    },
    [canSend, message, text, files, draft, isBusy, onQueue, onSend, onStopAndSend],
  );

  const room = MAX_ATTACHMENTS - files.length;
  const add = async (pick: (limit: number, track: TrackCopy) => Promise<Attachment[]>) => {
    if (!draft.active || !room) return;
    setFailed(false);
    try {
      draft.add(await pick(room, draft.track));
    } catch (error) {
      if (draft.active) showToast.error('Could not attach', error instanceof Error ? error.message : undefined);
    }
  };

  const edit = useCallback(
    (item: PendingMessage) => {
      if (!inboxKey) return;
      useChatInboxStore.getState().remove(inboxKey, item.id);
      setText((draft) => joinNotes(draft, item.text));
    },
    [inboxKey],
  );

  const sendLabel = isBusy ? 'Send to the agent now' : 'Send message';
  const addLabel = files.length ? `Add photos or files, ${files.length} attached` : 'Add photos or files';
  const addDisabled = saving || isBusy || room === 0;
  const field = (
    <AdaptiveTextInput
      style={{
        ...(stacked ? {} : { flex: 1, minWidth: 0 }),
        fontSize: t.type.prose,
        fontFamily: t.font.sans,
        lineHeight: t.leading.heading,
        // 44 at one line: the field is a target of its own, 8 clear of + and Send below it.
        minHeight: t.leading.heading + FIELD_PAD_Y * 2,
        maxHeight: t.leading.heading * t.chat.inputLines * fontScale + FIELD_PAD_Y * 2,
        paddingVertical: FIELD_PAD_Y,
        paddingHorizontal: stacked ? t.layout.related : 0,
        color: c.ink,
        ...Platform.select({ web: { outlineWidth: 0 } }),
      }}
      testID="agent-message-input"
      accessibilityLabel={isBusy && steerable ? 'Note for the next step' : 'Message'}
      placeholder={isBusy && steerable ? 'Add a note…' : placeholder}
      placeholderTextColor={c.muted}
      value={text}
      onChangeText={setText}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onSubmitEditing={() => submit('send')}
      multiline
      numberOfLines={Platform.OS === 'web' ? 1 : undefined}
      onKeyPress={
        Platform.OS === 'web'
          ? (event) => {
              const key = event.nativeEvent as { key: string; shiftKey?: boolean; isComposing?: boolean };
              if (key.key === 'Enter' && !key.shiftKey && !key.isComposing) {
                event.preventDefault();
                void submit('send');
              }
            }
          : undefined
      }
      maxLength={20000}
      editable={!saving && (!isBusy || steerable)}
      submitBehavior="newline"
    />
  );

  return (
    <View
      testID="agent-chat-composer"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{
        backgroundColor: floating ? 'transparent' : c[surface],
        paddingHorizontal: t.layout.gutter,
        paddingTop: t.layout.related,
        paddingBottom: bottomPadding,
        gap: t.layout.label,
      }}
    >
      {inboxKey &&
        pending.map((item) => (
          <PendingRow
            key={item.id}
            item={item}
            onEdit={() => edit(item)}
            onToggle={() =>
              useChatInboxStore.getState().setMode(inboxKey, item.id, item.mode === 'steer' ? 'queue' : 'steer')
            }
            onRemove={() => useChatInboxStore.getState().remove(inboxKey, item.id)}
          />
        ))}

      {failed && files.length > 0 && !isBusy && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
          <AlertCircle size={t.icon.medium} color={c.danger} />
          <Copy size="label" style={{ flex: 1, color: c.danger }} accessibilityLiveRegion="polite">
            Couldn’t attach all files. Nothing sent.
          </Copy>
          <Action kind="text" label="Retry attachments" small disabled={!canSend} onPress={() => void submit('send')}>
            Retry
          </Action>
        </View>
      )}
      <View
        style={{
          padding: t.layout.label,
          gap: t.layout.label,
          borderRadius: t.chat.composerRadius,
          borderWidth: 1,
          // The field edge at rest on every surface (its fill alone barely parts it from the run panel). Focus
          // steps to boundary, not ink: the box holds tiles and actions and stays focused while you chat, so an
          // ink ring would never go away.
          borderColor: focused ? c.boundary : c.line,
          backgroundColor: surface === 'paper' ? c.card : c.workspaceCard,
        }}
        testID="agent-chat-input-surface"
      >
        {files.length > 0 && (
          <View style={{ paddingHorizontal: t.layout.label, paddingTop: t.layout.label }}>
            <AttachmentTray
              attachments={files}
              onRemove={(id) => {
                const item = files.find((file) => file.id === id);
                if (item) {
                  setFailed(false);
                  draft.remove(item);
                }
              }}
            />
          </View>
        )}
        {stacked && field}
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: t.layout.label,
            marginTop: stacked ? t.layout.label : 0,
          }}
        >
          {attachable && <AddButton label={addLabel} disabled={addDisabled} onPress={() => ask('attach')} />}
          {stacked ? <View style={{ flex: 1 }} /> : field}
          {isBusy ? (
            <SendButton label="Stop response" onPress={onStop} stop />
          ) : (
            <Action
              kind="text"
              icon={Sparkles}
              label="Try a request"
              testID="agent-ideas"
              disabled={saving}
              onPress={onShowIdeas}
            />
          )}
          {isBusy && steerable && (
            <Action
              kind="text"
              icon={ChevronDown}
              label="Sending options"
              disabled={!canSend}
              onPress={() => ask('timing')}
            />
          )}
          <SendButton
            label={sendLabel}
            onPress={() => submit('send')}
            disabled={!canSend}
            onLongPress={isBusy && steerable && canSend ? () => ask('timing') : undefined}
          />
        </View>
      </View>
      <Sheet
        title={menu === 'timing' ? 'Sending options' : 'Attach'}
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        stackBehavior="push"
        onDismiss={finish}
      >
        {menu === 'timing' ? (
          <View>
            <MenuAction icon={Clock} label="Send after this turn" onPress={() => choose(() => void submit('queue'))} />
            <MenuAction icon={Square} label="Stop and send" onPress={() => choose(() => void submit('stop'))} />
          </View>
        ) : (
          <View>
            <MenuAction icon={ImageIcon} label="Photos" onPress={() => choose(() => void add(pickPhotos))} />
            <MenuAction icon={Camera} label="Camera" onPress={() => choose(() => void add(takePhoto))} />
            <MenuAction
              icon={Folder}
              label="Files"
              detail={photosOnly ? 'Images only' : undefined}
              onPress={() => choose(() => void add((limit, track) => pickFiles(limit, track, photosOnly)))}
            />
            <MenuAction
              icon={Images}
              label="From Gallery"
              detail={galleryCount + ' ' + (galleryCount === 1 ? 'image' : 'images')}
              onPress={() => choose(() => setGalleryOpen(true))}
            />
            <MenuAction icon={Sparkles} label="Try a request" onPress={() => choose(onShowIdeas)} />
          </View>
        )}
      </Sheet>
      {attachable && (
        <>
          <GalleryPickerSheet
            onPhotos={() => void add(pickPhotos)}
            open={galleryOpen}
            limit={room}
            onClose={() => setGalleryOpen(false)}
            onPick={(assets) => void add((_, track) => fromGallery(assets, track))}
          />
        </>
      )}
    </View>
  );
});

/** The field's vertical padding: one line of text comes to 44 (the touch target), never less than the old 8. */
const FIELD_PAD_Y = Math.max(t.layout.related, (t.height.touch - t.leading.heading) / 2);

/** The tray shows the attachments. Keep their count in the menu's accessible name. */
function AddButton({ label, disabled, onPress }: { label: string; disabled?: boolean; onPress?: () => void }) {
  const c = useDesign();
  return (
    <PressSurface
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: t.height.touch,
        height: t.height.touch,
        borderRadius: t.height.touch / 2,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? t.opacity.disabled : 1,
      }}
    >
      <Plus size={t.icon.large} color={c.ink} strokeWidth={iconStroke(t.icon.large)} />
    </PressSurface>
  );
}

/** The visible circle sits inside a full-sized target. */
function SendButton({
  label,
  disabled,
  onPress,
  onLongPress,
  stop,
}: {
  stop?: boolean;
  label: string;
  disabled?: boolean;
  onPress?: () => void;
  onLongPress?: () => void;
}) {
  const c = useDesign();
  return (
    <PressSurface
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      style={{
        width: t.height.touch,
        height: t.height.touch,
        borderRadius: t.height.touch / 2,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: t.height.control,
          height: t.height.control,
          borderRadius: t.height.control / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: disabled ? c.well : c.tint,
        }}
      >
        {stop ? (
          <View
            style={{
              backgroundColor: c.onTint,
              borderRadius: t.layout.label / 2,
              width: t.chat.stopMark,
              height: t.chat.stopMark,
            }}
          />
        ) : (
          <ArrowUp size={t.icon.large} color={disabled ? c.muted : c.onTint} strokeWidth={iconStroke(t.icon.large)} />
        )}
      </View>
    </PressSurface>
  );
}

/**
 * A message waiting for the agent: tap it to edit (it returns to the field),
 * tap its timing to switch between the next step and the next turn.
 */
function PendingRow({
  item,
  onEdit,
  onToggle,
  onRemove,
}: {
  item: PendingMessage;
  onEdit: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const c = useDesign();
  const steer = item.mode === 'steer';
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        minHeight: t.height.touch,
        paddingLeft: t.layout.field,
        borderRadius: t.radius.control,
        borderLeftWidth: 1,
        borderLeftColor: c.boundary,
      }}
    >
      <PressSurface
        accessibilityRole="button"
        accessibilityLabel={`Edit: ${item.text}`}
        onPress={onEdit}
        outerStyle={{ flex: 1, minWidth: 0 }}
        style={{
          paddingVertical: t.layout.label,
          gap: t.layout.label,
        }}
      >
        <Copy muted size="metadata">
          {steer ? 'Before the next step' : 'After this turn'}
        </Copy>
        <Copy size="label" numberOfLines={2}>
          {item.text}
        </Copy>
      </PressSurface>
      <Action
        kind="text"
        icon={steer ? Clock : ArrowUp}
        label={steer ? 'Send after this turn instead' : 'Send before its next step instead'}
        onPress={onToggle}
      />
      <Action kind="text" icon={X} label="Remove" onPress={onRemove} />
    </View>
  );
}
