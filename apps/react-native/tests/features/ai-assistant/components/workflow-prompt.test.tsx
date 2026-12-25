import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WorkflowPrompt } from '@/features/ai-assistant/components/workflow-prompt';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Action } from '@/components/ui/design-system/primitives';
import { TextareaInput } from '@/components/ui/textarea';
import { showToast } from '@/utils/toast';

jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn() } }));
jest.mock('@/constants/icons', () => ({ ChevronRight: 'ChevronRight' }));
jest.mock('@/components/ui/textarea', () => ({ Textarea: 'Textarea', TextareaInput: 'Editor' }));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: 'Button' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: 'Sheet',
  SheetActions: 'Actions',
  useDiscardGuard: (dirty: boolean, close: () => void) => {
    const { createElement, useState } = jest.requireActual('react');
    const [asking, setAsking] = useState(false);
    return {
      request: () => (dirty ? setAsking(true) : close()),
      confirm: asking
        ? createElement('Confirm', {
            testID: 'discard-prompt',
            keep: () => setAsking(false),
            discard: () => {
              setAsking(false);
              close();
            },
          })
        : null,
    };
  },
}));

let tree: ReactTestRenderer;
const state = useAIAssistantStore.getState;
const sheet = () => tree.root.findByType(Sheet).props;
const editor = () => tree.root.findByType(TextareaInput).props;
const cancel = () => act(() => tree.root.findByType(SheetActions).props.onCancel());
const open = () => act(() => tree.root.findByType(PressSurface).props.onPress());
const confirm = () => tree.root.findByProps({ testID: 'discard-prompt' }).props;
const save = () => tree.root.findByType(Action).props.onPress();

beforeEach(async () => {
  jest.clearAllMocks();
  await useAIAssistantStore.persist.rehydrate();
  await state().setCustomPrompt('Keep the original');
  act(() => {
    tree = create(<WorkflowPrompt />);
  });
  open();
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
});

test('Cancel asks before losing edits, Keep editing returns to the draft and Discard preserves the original', () => {
  expect(sheet().description).toMatch(/workflow assistant/);
  act(() => editor().onChangeText('Draft'));
  expect(sheet().dirty).toBe(true);
  cancel();
  act(() => confirm().keep());
  expect(editor().value).toBe('Draft');
  cancel();
  act(() => confirm().discard());
  expect(sheet().open).toBe(false);
  open();
  expect(editor().value).toBe('Keep the original');
  expect(sheet().dirty).toBe(false);
  cancel();
  expect(sheet().open).toBe(false);
  expect(showToast.success).not.toHaveBeenCalled();
});

test('a storage failure keeps the prior setting and the editable draft, and retry saves once', async () => {
  act(() => editor().onChangeText('New prompt'));
  const before = state().provider;
  const write = jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('Storage unavailable'));
  await act(async () => save());
  expect(state().customPrompt).toBe('Keep the original');
  expect(editor().value).toBe('New prompt');
  expect(sheet().open).toBe(true);
  expect(showToast.success).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ accessibilityRole: 'alert' })).toBeDefined();
  write.mockClear();
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(write).toHaveBeenCalledTimes(1);
  expect(showToast.success).toHaveBeenCalledTimes(1);
  expect(sheet().open).toBe(false);
  expect(state().provider).toBe(before);
  expect(state().customPrompt).toBe('New prompt');
  open();
  expect(editor().value).toBe('New prompt');
  act(() => editor().onChangeText(''));
  await act(async () => save());
  expect(state().customPrompt).toBe('');
});
