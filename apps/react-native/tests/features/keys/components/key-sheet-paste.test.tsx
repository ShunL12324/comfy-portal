import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { spokenMeta } from '@/components/ui/design-system/sheet-content-rules';
import { getStringAsync } from 'expo-clipboard';
import { useServersStore } from '@/features/server/stores/server-store';
import { KeySheet, useKeySheet } from '@/features/keys/components/key-sheet';
import { saveKey, removeKey, testKey } from '@/features/keys/services/keys';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';

function mockView(name: string) {
  return function MockLeaf(props: any) {
    return jest.requireActual('react').createElement(name, props, props.children);
  };
}

jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn() }));
jest.mock('@/utils/toast', () => ({ showToast: { success: jest.fn(), error: jest.fn() } }));
jest.mock('@/constants/icons', () => new Proxy({}, { get: () => () => null }));
jest.mock('@/features/ai-assistant/model', () => ({ PROVIDER_LABELS: {} }));
jest.mock('@/features/keys/services/keys', () => ({
  saveKey: jest.fn(),
  removeKey: jest.fn(),
  testKey: jest.fn(),
  serverTokenGuard: jest.requireActual('@/features/keys/services/keys').serverTokenGuard,
}));
jest.mock('@/features/keys/components/key-row', () => ({ KeyTile: mockView('KeyTile') }));
jest.mock('@/components/ui/view', () => ({ View: mockView('View') }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: mockView('Action'),
  ActionRow: mockView('Row'),
  Row: mockView('Row'),
  Copy: mockView('Copy'),
  useDesign: () => ({}),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ProgressLine: mockView('ProgressLine'),
  Property: mockView('Property'),
  PropertyList: mockView('PropertyList'),
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: mockView('RemoveConfirm') }));
jest.mock('@/components/self-ui/form-input/bottom-sheet-form-input', () => ({
  BottomSheetFormInput: ({ trailing, ...props }: any) =>
    jest.requireActual('react').createElement('Field', props, trailing),
}));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: mockView('Sheet'),
  SheetOption: ({ label, ...props }: any) => jest.requireActual('react').createElement('Action', props, label),
  SheetActions: mockView('Actions'),
  DestructiveAction: mockView('Danger'),
  useDiscardGuard: (dirty: boolean, discard: () => void) => {
    const { useState, createElement } = jest.requireActual('react');
    const [asking, setAsking] = useState(false);
    return {
      request: () => (dirty ? setAsking(true) : discard()),
      confirm: asking
        ? createElement('Confirm', {
            discard: () => {
              setAsking(false);
              discard();
            },
            keep: () => setAsking(false),
          })
        : null,
    };
  },
}));

let tree: ReactTestRenderer;
const field = () => tree.root.findByType('Field' as any).props;
const press = (label: string) => {
  const action = tree.root.findAllByType('Action' as any).find((button) => button.props.children === label);
  expect(action).toBeDefined();
  act(() => {
    action!.props.onPress();
  });
};
const cancel = () =>
  act(() => {
    tree.root.findByType('Actions' as any).props.onCancel();
  });
const confirm = (how: 'discard' | 'keep') =>
  act(() => {
    tree.root.findByType('Confirm' as any).props[how]();
  });
const edit = (text: string) =>
  act(() => {
    field().onChangeText(text);
  });
function delayedPaste() {
  let finish!: (value: string) => void;
  (getStringAsync as jest.Mock).mockImplementationOnce(
    () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      }),
  );
  press('Paste');
  return async (value: string) => {
    await act(async () => {
      finish(value);
    });
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  useKeyIndexStore.getState().put('hf', { state: 'valid', lastFour: 'old1' });
  act(() => {
    tree = create(<KeySheet id="hf" open onClose={jest.fn()} />);
  });
  press('Replace token');
});
afterEach(() => {
  act(() => {
    tree.unmount();
  });
  expect(saveKey).not.toHaveBeenCalled();
  expect(removeKey).not.toHaveBeenCalled();
  expect(useKeyIndexStore.getState().entries.hf?.lastFour).toBe('old1');
});

test('the independent details sheet still identifies the saved token visually and in its spoken hint', () => {
  cancel();
  const { title } = tree.root.findByType('Sheet' as any).props;
  const meta = tree.root.findByType('ProgressLine' as any).props.detail;
  expect(title).toBe('Hugging Face token');
  expect(meta).toContainEqual({ value: 'ends old1' });
  expect(spokenMeta(meta)).toContain('ends old1');
});

test('keep editing retains a pasted draft, discard or clearing the field immediately restores Paste', async () => {
  await delayedPaste()('draft-one');
  expect(field().value).toBe('draft-one');
  cancel();
  confirm('keep');
  expect(field().value).toBe('draft-one');
  cancel();
  confirm('discard');
  press('Replace token');
  expect(field().value).toBe('');
  await delayedPaste()('draft-two');
  edit('');
  await delayedPaste()('draft-three');
  expect(field().value).toBe('draft-three');
});

test('late clipboard text never overwrites manual input', async () => {
  const finish = delayedPaste();
  edit('typed');
  await finish('old');
  expect(field().value).toBe('typed');
});

test('a discarded paste cannot fill the next replacement', async () => {
  edit('my draft');
  const finish = delayedPaste();
  cancel();
  confirm('discard');
  press('Replace token');
  await finish('old');
  expect(field().value).toBe('');
});

test('cancelling without any input invalidates an in-flight paste', async () => {
  const finish = delayedPaste();
  cancel();
  await finish('old');
  press('Replace token');
  expect(field().value).toBe('');
});

const server = {
  id: 'studio',
  name: 'Studio',
  host: 'a.test',
  port: 8188,
  useSSL: 'Auto' as const,
  status: 'online' as const,
};
const targetId = 'server.studio';

function Door() {
  const { show, element } = useKeySheet();
  return (
    <>
      {jest.requireActual('react').createElement('Door', { testID: 'open-door', onPress: () => show(targetId) })}
      {element}
    </>
  );
}

function prepareDoor() {
  act(() => {
    useServersStore.setState({ servers: [server] });
    useKeyIndexStore.getState().put(targetId, { state: 'valid', lastFour: 'old2' });
    tree.update(<Door />);
  });
  return tree.root.findByProps({ testID: 'open-door' }).props.onPress as () => void;
}

test('the destination is captured at tap time, before the first render of the key sheet', () => {
  const openDoor = prepareDoor();
  act(() => {
    openDoor();
    useServersStore.setState({ servers: [{ ...server, host: 'b.test', tokenSlot: 'new-location' }] });
  });
  expect(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children).toMatch(/connection changed/);
  expect(tree.root.findAllByType('Field' as any)).toHaveLength(0);
  expect(tree.root.findByType('Sheet' as any).props.meta).toBeUndefined();
  expect(testKey).not.toHaveBeenCalled();
});

test.each(['moved', 'deleted'])(
  'after a rename the open token sheet remains usable, after %s stale buttons do nothing',
  async (change) => {
    const openDoor = prepareDoor();
    act(() => openDoor());
    act(() => {
      useServersStore.setState({ servers: [{ ...server, name: 'Renamed' }] });
    });
    const oldTest = tree.root.findAllByType('Action' as any).find((button) => button.props.children === 'Test again')!
      .props.onPress;
    const oldRemove = tree.root.findByType('RemoveConfirm' as any).props.onConfirm;
    press('Replace token');
    edit('fake-pending');
    const oldSave = field().onSubmitEditing;
    const finish = delayedPaste();
    act(() => {
      useServersStore.setState({ servers: change === 'moved' ? [{ ...server, tokenSlot: 'new-location' }] : [] });
    });
    await finish('late-fake-value');
    act(() => {
      oldTest();
      oldRemove();
      oldSave();
    });
    expect(tree.root.findByProps({ accessibilityRole: 'alert' }).props.children).toMatch(/connection changed/);
    expect(tree.root.findAllByType('Field' as any)).toHaveLength(0);
    expect(tree.root.findByType('RemoveConfirm' as any).props.isOpen).toBe(false);
    expect(testKey).not.toHaveBeenCalled();
    expect(useKeyIndexStore.getState().entries[targetId]?.lastFour).toBe('old2');
  },
);
