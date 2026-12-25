import { SheetAwareTextInput } from '@/components/self-ui/adaptive-sheet-components';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { ChevronLeft, ChevronRight, RotateCcw } from '@/constants/icons';
import { createPromptFocus, type PromptPart, type PromptSession } from '@/features/comfy-node/utils/prompt-focus';
import { flushPromptDrafts } from '@/features/comfy-node/utils/prompt-draft';
import { createContext, useContext, useRef, useState, type ReactNode, type ComponentRef } from 'react';
import { Keyboard, useWindowDimensions, View } from 'react-native';
import { useKeyboardState } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type Workspace = {
  register: (field: PromptPart) => () => void;
  expand: (nodeId: string, input: string) => void;
};
const FocusContext = createContext<Workspace | null>(null);
export const usePromptFocus = () => useContext(FocusContext);

export function PromptWorkspace({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<PromptSession | null>(null);
  const [workspace] = useState<Workspace>(() => {
    const fields = new Set<PromptPart>();
    return {
      register(field) {
        fields.add(field);
        return () => fields.delete(field);
      },
      expand(id, input) {
        flushPromptDrafts();
        setSession(createPromptFocus([...fields], id, input));
      },
    };
  });
  return (
    <FocusContext.Provider value={workspace}>
      {children}
      {session && <FullText session={session} onDismiss={() => setSession(null)} />}
    </FocusContext.Provider>
  );
}

function FullText({ session, onDismiss }: { session: PromptSession; onDismiss: () => void }) {
  const c = useDesign();
  const [state, render] = useState(session.state);
  const [open, setOpen] = useState(true);
  const [conflict, setConflict] = useState(false);
  const input = useRef<ComponentRef<typeof SheetAwareTextInput>>(null);
  const { height, fontScale } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const keyboard = useKeyboardState((s) => s.height);
  const pageHeight = (height - top) * 0.9;
  const space = Math.max(
    t.height.action,
    pageHeight - Math.max(bottom, keyboard) - t.node.promptChrome * Math.max(1, fontScale),
  );
  const close = () => {
    Keyboard.dismiss();
    setOpen(false);
  };
  const direction = (step: -1 | 0 | 1) => {
    if (step === 0) session.reset();
    else session.move(step);
    const next = session.state();
    render(next);
    const field = input.current;
    field?.focus();
    const cursor = next.selection ?? { start: 0, end: 0 };
    requestAnimationFrame(() => {
      if (session.state().index === next.index && input.current === field)
        field?.setSelection(cursor.start, cursor.end);
    });
  };
  const reset = (
    <Action
      kind="text"
      icon={RotateCcw}
      label="Revert changes"
      disabled={!state.changed}
      onPress={() => direction(0)}
    />
  );
  const actions = (
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', marginHorizontal: -t.layout.related }}>
      {state.count > 1 && (
        <>
          <Action
            kind="text"
            icon={ChevronLeft}
            label="Previous prompt"
            disabled={!state.previous}
            onPress={() => direction(-1)}
          />
          <Copy size="metadata" muted style={{ fontVariant: ['tabular-nums'], flexShrink: 1 }}>
            {state.index} of {state.count}
          </Copy>
          <Action
            kind="text"
            icon={ChevronRight}
            label="Next prompt"
            disabled={!state.next}
            onPress={() => direction(1)}
          />
        </>
      )}
      <View style={{ flex: 1 }} />
      {reset}
      <Action
        kind="text"
        testID="prompt-done"
        onPress={() => {
          if (session.done()) close();
          else setConflict(true);
        }}
      >
        Done
      </Action>
    </View>
  );
  return (
    <Sheet
      open={open}
      stackBehavior="push"
      title={state.title}
      dirty={state.dirty}
      snapPoints={[pageHeight]}
      footer={actions}
      onClose={() => {
        session.cancel();
        close();
      }}
      onDismiss={onDismiss}
    >
      {conflict && <Copy accessibilityRole="alert">The original text changed. Close and reopen this field.</Copy>}
      <SheetAwareTextInput
        ref={input}
        testID="prompt-expanded"
        accessibilityLabel={state.title}
        multiline
        autoFocus
        textAlignVertical="top"
        style={{ color: c.ink, fontFamily: t.font.sans, ...t.node.fullPrompt, height: space, padding: 0 }}
        placeholder="Type here…"
        placeholderTextColor={c.faint}
        value={state.text}
        onChangeText={(value) => {
          session.change(value);
          render(session.state());
        }}
        onSelectionChange={(e) => session.select(e.nativeEvent.selection)}
      />
    </Sheet>
  );
}
