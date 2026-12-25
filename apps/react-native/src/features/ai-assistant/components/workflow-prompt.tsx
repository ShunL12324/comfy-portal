import { useRef, useState } from 'react';
import { Keyboard, useWindowDimensions } from 'react-native';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { Sheet, SheetActions, useDiscardGuard } from '@/components/ui/design-system/overlays';
import { SettingsRow } from './settings-row';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { Textarea, TextareaInput } from '@/components/ui/textarea';
import { designTokens as t } from '@/constants/design-tokens';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { showToast } from '@/utils/toast';

/** This instruction is saved independently of the provider and applied only by the workflow assistant. */
export function WorkflowPrompt() {
  const c = useDesign();
  const { height } = useWindowDimensions();
  const fieldHeight = Math.min(t.instructions.max, Math.max(t.instructions.min, height * t.instructions.fraction));
  const prompt = useAIAssistantStore((state) => state.customPrompt);
  const [draft, setDraft] = useState<string>();
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const dirty = draft !== undefined && draft !== prompt;
  const close = () => {
    if (writing.current) return;
    setDraft(undefined);
    setError(false);
  };
  const cancel = useDiscardGuard(dirty, close);
  const save = async () => {
    if (draft === undefined || writing.current) return;
    writing.current = true;
    setSaving(true);
    setError(false);
    try {
      await useAIAssistantStore.getState().setCustomPrompt(draft);
      setDraft(undefined);
      showToast.success('Custom prompt saved');
    } catch {
      setError(true);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  return (
    <>
      <SettingsRow
        compact
        title="Custom prompt"
        testID="workflow-prompt"
        value={prompt.trim() ? 'Set' : undefined}
        onPress={() => {
          Keyboard.dismiss();
          setDraft(prompt);
        }}
      />
      <Sheet
        open={draft !== undefined}
        title="Custom prompt"
        description="Only the workflow assistant uses these instructions."
        dirty={dirty}
        dismissible={!saving}
        onClose={close}
      >
        <BottomSheetProvider isInSheet>
          <Copy size="label" style={{ fontFamily: t.font.medium }}>
            Instructions
          </Copy>
          <Textarea
            size="md"
            className="bg-well w-full"
            style={{ borderRadius: t.radius.control, height: fieldHeight }}
          >
            <TextareaInput
              accessibilityLabel="Workflow assistant instructions"
              placeholder="For example, suggest changes in Japanese."
              value={draft ?? prompt}
              editable={!saving}
              onChangeText={(value) => {
                setError(false);
                setDraft(value);
              }}
              style={{
                ...t.node.prompt,
                color: c.ink,
                fontFamily: t.font.sans,
                paddingHorizontal: t.node.promptPad,
                paddingVertical: t.node.promptPad,
              }}
            />
          </Textarea>
        </BottomSheetProvider>
        {error && (
          <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
            Couldn’t save the prompt. Your draft is still here. Try again.
          </Copy>
        )}
        <SheetActions onCancel={cancel.request} cancelDisabled={saving}>
          <Action kind="primary" fill loading={saving} onPress={save}>
            Save
          </Action>
        </SheetActions>
      </Sheet>
      {cancel.confirm}
    </>
  );
}
