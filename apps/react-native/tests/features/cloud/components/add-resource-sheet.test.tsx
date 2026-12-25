import { pauseEnvironmentWrite } from '../../../support/environment-write';
import * as Clipboard from 'expo-clipboard';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { AddResourceSheet } from '@/features/cloud/components/add-resource-sheet';
import { useEnvironmentStore } from '@/features/cloud/stores/environment-store';
import { peekSecret } from '@/services/secrets/vault';

const mockKeySheet = jest.fn();
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn() }));
jest.mock('@/components/common/selectors/option-selector', () => ({ OptionSelector: () => null }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children }: any) => children,
  SheetActions: ({ children }: any) => children,
  useDiscardGuard: (_dirty: boolean, close: () => void) => ({ request: close, confirm: null }),
}));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  Field: ({ trailing }: any) => trailing ?? null,
  Copy: () => null,
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/press-surface', () => ({ PressSurface: ({ children }: any) => children }));
jest.mock('@/constants/icons', () => ({ Box: () => null, ChevronDown: () => null }));
jest.mock('@/features/keys/components/key-sheet', () => ({
  useKeySheet: () => ({ show: mockKeySheet, element: null }),
}));
jest.mock('@/features/keys/stores/key-index-store', () => ({ useKeyEntry: () => undefined }));
jest.mock('@/services/secrets/vault', () => ({ peekSecret: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn() } }));
jest.mock('@/utils/uuid', () => ({ generateUUID: () => 'studio' }));

const store = useEnvironmentStore.getState;
const current = () => store().getEnvironment('studio')!;
const onSaved = jest.fn();
const onClose = jest.fn();
const fixtures = [
  { type: 'file', path: 'vae/moss.safetensors', size: 4096 },
  { type: 'file', path: 'vae/sub/moss.safetensors', size: 8192 },
];
const answer = (value: unknown) => new Response(JSON.stringify(value));
const address = 'https://huggingface.co/art/forest/blob/main/vae/moss.safetensors';
let tree: ReactTestRenderer;
const open = (model = true, expected = '') => {
  act(() => {
    tree = create(<AddResourceSheet environmentId="studio" {...{ model, expected, onSaved, onClose }} />);
  });
};
const sheet = () => tree.root.findByType(Sheet).props;
const button = () => tree.root.findAllByType(Action).find((item) => item.props.kind === 'primary')!.props;
const paste = () =>
  tree.root
    .findAllByType(Action)
    .find((item) => item.props.testID === 'resource-paste')!
    .props.onPress();
const input = () => tree.root.findAllByType(Field)[0].props;
const selector = (title: string) =>
  tree.root.findAllByType(OptionSelector).find((item) => item.props.title === title)!.props;
const notice = () => tree.root.findByType(Notice).props;
const submit = async () => {
  await act(async () => {
    await button().onPress();
  });
};
const setUrl = (url: string) => act(() => input().onChange(url));
const choose = (title: string, value: string) => act(() => selector(title).onChange(value));
beforeEach(async () => {
  jest.clearAllMocks();
  await useEnvironmentStore.persist.rehydrate();
  useEnvironmentStore.setState({ environments: [] });
  await store().addEnvironment({ name: 'Studio', description: '', models: [], workflows: [], extensions: [] });
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline: simulated-secret'));
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
});

it('asks for an explicit file in a repository, distinguishes duplicate basenames and writes only after review', async () => {
  open();
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  setUrl('art/forest');
  jest.mocked(fetch).mockResolvedValueOnce(answer(fixtures));
  await act(async () => {
    const review = button().onPress;
    await Promise.all([review(), review()]);
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    'https://huggingface.co/api/models/art/forest/tree/main?recursive=true',
    expect.anything(),
  );
  expect(selector('File').options.map((option: { description: string }) => option.description)).toEqual([
    'vae · 4 KB',
    'vae/sub · 8 KB',
  ]);
  expect(button().disabled).toBe(true);
  expect(selector('Source')).toMatchObject({ panelTitle: 'Model sources', searchNoun: 'model sources' });
  expect(selector('Destination')).toMatchObject({
    panelTitle: 'Model folders',
    searchNoun: 'model folders',
    value: '',
  });
  expect(selector('File')).toMatchObject({ initiallyOpen: true, panelTitle: 'Model files', searchNoun: 'model files' });
  choose('File', '1');
  expect(selector('Destination').value).toBe('vae');
  expect(current().models).toHaveLength(0);
  choose('Destination', 'loras');
  const save = button().onPress;
  await act(async () => {
    await Promise.all([save(), save()]);
  });
  expect(current().models).toEqual([
    expect.objectContaining({
      filename: 'moss.safetensors',
      type: 'loras',
      sizeBytes: 8192,
      url: 'https://huggingface.co/art/forest/resolve/main/vae/sub/moss.safetensors',
      pageUrl: 'https://huggingface.co/art/forest',
    }),
  ]);
  expect(onSaved).not.toHaveBeenCalled();
  act(() => sheet().onDismiss());
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('retries a failed lookup in place, using the exact linked path and the filename the workflow needs', async () => {
  open(true, 'needed.sft');
  setUrl(address);
  await submit();
  expect(notice().title).not.toContain('simulated-secret');
  expect(button().children).toBe('Retry');
  expect(input().value).toBe(address);
  jest.mocked(fetch).mockResolvedValueOnce(answer([...fixtures].reverse()));
  await act(async () => {
    await button().onPress();
  });
  expect(selector('File').value).toBe('1');
  expect(selector('File').initiallyOpen).toBe(false);
  expect(selector('File').options[1].description).toContain('4 KB');
  await submit();
  expect(current().models[0]).toMatchObject({ filename: 'needed.sft', sizeBytes: 4096, type: 'vae' });
});

it('drops a late provider response and a stale clipboard value when the source or typed address changes', async () => {
  open();
  let finish!: (response: Response) => void;
  jest.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  setUrl('art/forest');
  let reading!: Promise<void>;
  act(() => {
    reading = button().onPress();
  });
  choose('Source', 'direct');
  expect(input().value).toBe('');
  let copied!: Promise<void>;
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(address);
  act(() => {
    copied = paste();
  });
  const direct = 'https://example.org/real.sft';
  setUrl(direct);
  await act(async () => {
    finish(answer(fixtures));
    await Promise.all([reading, copied]);
  });
  expect(input().value).toBe(direct);
  expect(tree.root.findAllByType(OptionSelector).some((item) => item.props.title === 'File')).toBe(false);
  await submit();
  await submit();
  expect(current().models[0]).toMatchObject({ url: direct, filename: 'real.sft' });
  expect(current().models[0].sizeBytes).toBeUndefined();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('offers the right key only after rejection, preserves Civitai file selection and shows no key in the form', async () => {
  open();
  choose('Source', 'civitai');
  setUrl('https://civitai.com/models/111?modelVersionId=222&fileId=4');
  expect(mockKeySheet).not.toHaveBeenCalled();
  jest.mocked(fetch).mockResolvedValueOnce(new Response('', { status: 401 }));
  await submit();
  expect(button().children).toBe('Add key');
  act(() => button().onPress());
  expect(mockKeySheet).toHaveBeenCalledWith('civitai', expect.objectContaining({ setup: true }));
  jest.mocked(fetch).mockResolvedValueOnce(
    answer({
      name: 'Winter',
      model: { name: 'Sky', type: 'LORA' },
      files: [
        { id: 3, name: 'same.safetensors', primary: true, sizeKB: 10 },
        { id: 4, name: 'same.safetensors', sizeKB: 20 },
      ],
    }),
  );
  await act(async () => {
    mockKeySheet.mock.calls[0][1].onChange({ saved: true });
  });
  expect(selector('File').value).toBe('1');
  await submit();
  expect(current().models[0]).toMatchObject({
    url: 'https://civitai.com/api/download/models/222?fileId=4',
    type: 'loras',
    sizeBytes: 20480,
  });
});

it('refuses an absent explicit file rather than substituting a different primary', async () => {
  open();
  choose('Source', 'civitai');
  setUrl('https://civitai.com/models/111?modelVersionId=222&fileId=4');
  jest.mocked(fetch).mockResolvedValueOnce(answer({ files: [{ id: 3, name: 'other.sft', primary: true }] }));
  await submit();
  expect(notice().title).toMatch(/no longer listed/);
  expect(current().models).toHaveLength(0);
});

it('rejects credentials and provider mismatches before any network or key access, and never echoes a private clipboard value', async () => {
  open();
  const privateUrl = address + '?token=marked-secret';
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce(privateUrl);
  await act(async () => {
    await paste();
  });
  expect(input().value).toBe('');
  expect(notice().title).not.toContain('marked-secret');
  setUrl(privateUrl);
  await submit();
  expect(notice().title).toMatch(/Remove credentials/);
  setUrl('https://other.example/file.sft');
  await submit();
  expect(notice().title).toMatch(/selected source/);
  expect(fetch).not.toHaveBeenCalled();
  expect(peekSecret).not.toHaveBeenCalled();
  expect(current().models).toHaveLength(0);
});

it('rejects a stale review if an Agent replaced the target while the form was open', async () => {
  open();
  choose('Source', 'direct');
  setUrl('https://example.org/new.sft');
  await submit();
  await store().updateEnvironment('studio', { models: [{ url: 'https://other.org/new.sft', type: 'checkpoints' }] });
  const modified = current();
  await submit();
  expect(notice().title).toMatch(/models changed/);
  expect(current()).toBe(modified);
  expect(sheet().open).toBe(true);
  await submit();
  expect(button().children).toBe('Update model');
  expect(tree.root.findByProps({ testID: 'resource-update-target' }).props.children).toBe(
    'Updates new.sft in Checkpoint.',
  );
});

it('accepts GitHub owner/repository and never saves private credentials or a duplicate extension', async () => {
  open(false);
  setUrl('https://github.com/studio/tools?token=marked-secret');
  await submit();
  expect(notice().title).toMatch(/Remove credentials/);
  expect(notice().title).not.toContain('marked-secret');
  expect(current().extensions).toHaveLength(0);
  setUrl('studio/tools.git');
  await submit();
  act(() => sheet().onDismiss());
  act(() => tree.unmount());
  open(false);
  setUrl('STUDIO/TOOLS/');
  await submit();
  expect(current().extensions).toEqual(['https://github.com/studio/tools']);
  expect(fetch).not.toHaveBeenCalled();
});

it('retains the reviewed file and folder if an early dismissal races a failed save', async () => {
  open();
  setUrl('art/forest');
  jest.mocked(fetch).mockResolvedValueOnce(answer(fixtures));
  await submit();
  choose('File', '1');
  choose('Destination', 'loras');
  const disk = pauseEnvironmentWrite();
  let saving!: Promise<void>;
  act(() => {
    saving = button().onPress();
  });
  await disk.started;
  act(() => sheet().onDismiss());
  expect(onSaved).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => {
    disk.reject();
    await saving;
  });
  expect(current().models).toHaveLength(0);
  expect(input().value).toBe('art/forest');
  expect(selector('File').value).toBe('1');
  expect(selector('Destination').value).toBe('loras');
  expect(notice().title).toMatch(/Try again/);
  expect(button().children).toBe('Retry');
  expect(sheet().open).toBe(true);
  await submit();
  act(() => sheet().onDismiss());
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(current().models).toEqual([expect.objectContaining({ type: 'loras', sizeBytes: 8192 })]);
});
