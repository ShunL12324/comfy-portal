import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AIAssistantScreen from '@/app/settings/ai-assistant';
import { FormInput } from '@/components/self-ui/form-input';
import { NumberSlider } from '@/components/self-ui/slider';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Action } from '@/components/ui/design-system/primitives';
import { saveProviderDraft } from '@/features/ai-assistant/services/provider-settings';
import type { AIProvider } from '@/features/ai-assistant/types';

let mockProvider: AIProvider;
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('expo-router/react-navigation', () => ({ useNavigation: () => ({}), usePreventRemove: jest.fn() }));
jest.mock('@/features/ai-assistant/stores/ai-assistant-store', () => ({
  useAIAssistantStore: () => ({ provider: mockProvider, endpointKeys: {} }),
}));
jest.mock('@/features/ai-assistant/services/provider-settings', () => ({
  changedProvider: () => false,
  saveProviderDraft: jest.fn(),
}));
jest.mock('@/features/ai-assistant/model', () => ({
  PROVIDER_LABELS: { openai: 'OpenAI', 'openai-compatible': 'Compatible' },
  PROVIDER_MODEL_HINTS: {},
  PROVIDER_ORDER: ['openai', 'openai-compatible'],
  requiresEndpoint: jest.requireActual('@/features/ai-assistant/types').requiresEndpoint,
}));
jest.mock('@/features/ai-assistant/model-catalog', () => ({
  getCatalogModels: () => [{ id: 'gpt-4.1', name: 'GPT-4.1' }],
  loadCachedCatalog: async () => {},
}));
jest.mock('@/features/keys/stores/key-index-store', () => ({ useKeyIndexStore: () => ({ state: 'valid' }) }));
jest.mock('@/features/keys/components/key-sheet', () => ({ useKeySheet: () => ({ element: null }) }));
jest.mock('@/features/keys/services/keys', () => ({}));
jest.mock('@/features/ai-assistant/components/settings-row', () => ({ SettingsRow: 'Row' }));
jest.mock('@/features/ai-assistant/components/workflow-prompt', () => ({ WorkflowPrompt: 'Prompt' }));
jest.mock('@/components/common/selectors/bottom-sheet', () => ({ SearchableBottomSheet: 'Select' }));
jest.mock('@/components/layout/app-bar', () => ({ AppBar: 'AppBar' }));
jest.mock('@/components/layout/floating-bar-page', () => ({
  FloatingBarPage: 'Page',
  useFloatingBar: () => ({ insets: { top: 16, bottom: 34 } }),
}));
jest.mock('@/components/self-ui/form-input', () => ({ FormInput: 'Field' }));
jest.mock('@/components/self-ui/slider', () => ({ NumberSlider: 'Slider' }));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'Confirm' }));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: 'Sheet',
  SheetActions: 'SheetActions',
  DestructiveAction: 'Disconnect',
  useDiscardGuard: () => ({ confirm: null }),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ContentGroup: 'Group' }));
jest.mock('@/components/ui/design-system/page-scroll-view', () => ({ PageScrollView: 'Scroll' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  ActionRow: 'Actions',
  Copy: 'Copy',
  useDesign: () => ({}),
}));
jest.mock('@/constants/icons', () => new Proxy({}, { get: (_, key) => String(key) }));
jest.mock('@/utils/toast', () => ({ showToast: {} }));
jest.mock('@/hooks/use-floating-insets', () => ({ indicatorInsets: () => ({}) }));

let tree: ReactTestRenderer;
async function open(custom = false) {
  mockProvider = {
    id: 'saved',
    name: 'OpenAI',
    type: custom ? 'openai-compatible' : 'openai',
    modelName: custom ? 'family-2' : 'gpt-4.1',
    temperature: 0.7,
    endpointUrl: 'https://example.invalid/v1',
  };
  await act(async () => {
    tree = create(<AIAssistantScreen />);
  });
}
const row = (testID: string) => tree.root.findByProps({ testID }).props;
const save = () => tree.root.findAllByType(Action).find((item) => item.props.label === 'Save provider')!.props.onPress;
afterEach(() => {
  act(() => tree.unmount());
  jest.resetAllMocks();
});

test('a catalogue label stays readable, and a built-in provider never saves a stale custom address', async () => {
  await open();
  expect(row('assistant-model').value).toBe('GPT-4.1');
  expect(tree.root.findAllByType(FormInput)).toHaveLength(0);
  await act(save());
  expect(saveProviderDraft).toHaveBeenCalledWith(
    expect.objectContaining({ modelName: 'gpt-4.1', endpointUrl: undefined }),
    undefined,
  );
});

test('cancel keeps the saved temperature and a delayed slider event cannot reopen its sheet', async () => {
  await open();
  const temperature = () => tree.root.findAllByType(Sheet).find((sheet) => sheet.props.title === 'Temperature')!.props;
  act(() => row('assistant-temperature').onPress());
  const change = tree.root.findByType(NumberSlider).props.onChange;
  act(() => change(1.1));
  act(() => tree.root.findByType(SheetActions).props.onCancel());
  act(() => change(1.2));
  expect(temperature().open).toBe(false);
  expect(row('assistant-temperature').value).toBe('0.7');
  expect(saveProviderDraft).not.toHaveBeenCalled();
});

test('pending save freezes a custom endpoint and model, then releases both on failed storage for retry', async () => {
  await open(true);
  let fail!: () => void;
  jest.mocked(saveProviderDraft).mockReturnValueOnce(
    new Promise<void>((_, reject) => {
      fail = () => reject(new Error('storage'));
    }),
  );
  const fields = () => tree.root.findAllByType(FormInput).map((field) => field.props);
  const request = save();
  let pending!: Promise<void>;
  act(() => {
    pending = request();
    void request();
  });
  expect(saveProviderDraft).toHaveBeenCalledTimes(1);
  expect(fields().map((f) => f.editable)).toEqual([false, false]);
  act(() => {
    fields()[0].onChangeText('https://elsewhere.invalid');
    fields()[1].onChangeText('late');
  });
  await act(async () => {
    fail();
    await pending;
  });
  expect(fields().map((f) => f.editable)).toEqual([true, true]);
  expect(fields().map((f) => f.value)).toEqual([mockProvider.endpointUrl, mockProvider.modelName]);
  await act(save());
  expect(saveProviderDraft).toHaveBeenCalledTimes(2);
  expect(jest.mocked(saveProviderDraft).mock.calls[1]).toEqual(jest.mocked(saveProviderDraft).mock.calls[0]);
});
