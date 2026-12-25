import * as Clipboard from 'expo-clipboard';
import { createRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AddServerModal, type AddServerModalRef } from '@/features/server/components/add-server-modal';
import { EditServerModal, type EditServerModalRef } from '@/features/server/components/edit-server-modal';
import { useServersStore } from '@/features/server/stores/server-store';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { storeKey } from '@/features/keys/services/keys';
import { KeyRow } from '@/features/keys/components/key-row';
import { Sheet } from '@/components/ui/design-system/overlays';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { Notice } from '@/components/ui/design-system/notice';
import { serverSecretId } from '@/services/secrets/catalog';
import { peekSecret } from '@/services/secrets/vault';
import { probeScheme } from '@/services/server-scheme';
import { showToast } from '@/utils/toast';
import { resetKeys, seedKeys } from '../../../support/keys';

const mockOpen = jest.fn();
jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/features/server/utils/server-sync', () => ({}));
jest.mock('@/features/server/components/remove-connection-description', () => ({
  RemoveConnectionDescription: () => null,
}));
jest.mock('@/components/self-ui/form-input/bottom-sheet-form-input', () => ({ BottomSheetFormInput: () => null }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: () => null,
  Copy: () => null,
  Row: ({ children }: any) => children,
  FieldLabel: () => null,
  useDesign: () => ({ danger: 'danger' }),
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({ ContentGroup: ({ children }: any) => children }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: () => null }));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ children, open, footer }: any) =>
    open ? (
      <>
        {children}
        {footer}
      </>
    ) : null,
  SheetOption: () => null,
  SheetActions: ({ children }: any) => children,
  DestructiveAction: () => null,
  useDiscardGuard: (_dirty: boolean, close: () => void) => ({ request: close, confirm: null }),
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: () => null }));
jest.mock('@/components/ui/view', () => ({ View: ({ children }: any) => children }));
jest.mock('@/features/keys/components/key-row', () => ({ KeyRow: () => null }));
jest.mock('@/features/keys/components/key-sheet', () => ({ useKeySheet: () => ({ show: mockOpen, element: null }) }));
jest.mock('@/features/keys/utils/describe-key', () => ({ describeKey: () => ({}) }));
jest.mock('@/features/keys/services/keys', () => ({ storeKey: jest.fn(async () => {}) }));
jest.mock('@/services/server-scheme', () => ({ probeScheme: jest.fn(async () => true) }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn(), error: jest.fn(), success: jest.fn() } }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => '') }));
jest.mock('@/utils/uuid', () => {
  let serial = 0;
  return { generateUUID: () => 'test-' + ++serial };
});

const id = 'studio';
const key = serverSecretId(id);
const A = 'test-credential-for-A';
const store = useServersStore.getState;
const live = () => store().servers[0];
let tree: ReactTestRenderer;
const editRef = createRef<EditServerModalRef>();
const field = (testID: string, value: string) => act(() => tree.root.findByProps({ testID }).props.onChangeText(value));
const save = () =>
  act(async () => {
    await tree.root.findByProps({ testID: 'connection-save' }).props.onPress();
  });
const change = () =>
  tree.root.findAllByType(ConfirmDialog).find((item) => item.props.title === 'Change server address?')!.props;
const keyRow = () => tree.root.findByType(KeyRow).props;
const beginEdit = () => {
  act(() => {
    tree = create(<EditServerModal serverId={id} ref={editRef} />);
  });
  act(() => editRef.current!.present());
};
const beginAdd = async () => {
  const ref = createRef<AddServerModalRef>();
  act(() => {
    tree = create(<AddServerModal ref={ref} />);
  });
  await act(async () => ref.current!.present());
  field('add-server-name', 'New');
  field('add-server-host', 'a.example');
  act(() => tree.root.findByProps({ testID: 'add-server-token-add' }).props.onPress());
  const hold = tree.root.findByProps({ testID: 'add-server-token' }).props.onChangeText;
  act(() => hold(A));
  return hold;
};
beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([useServersStore.persist.rehydrate(), useKeyIndexStore.persist.rehydrate()]);
  resetKeys();
  await seedKeys({ [key]: A });
  useServersStore.setState({
    servers: [{ id, host: 'a.example', port: 8188, useSSL: 'Auto', name: 'Studio', token: A, status: 'online' }],
  });
});
afterEach(() => act(() => tree.unmount()));

it.each([
  ['host', 'b.example'],
  ['port', 'a.example:8189'],
])('hides token actions during a %s draft, cancels safely, then confirms the change', async (_name, value) => {
  beginEdit();
  const oldOpen = keyRow().onOpen;
  field('connection-host', value);
  expect(tree.root.findAllByType(KeyRow)).toHaveLength(0);
  act(oldOpen);
  expect(mockOpen).not.toHaveBeenCalled();
  await save();
  expect(change()).toMatchObject({ isOpen: true, destructive: true, confirmText: 'Remove token and save' });
  expect(live().token).toBe(A);
  act(() => change().onClose());
  expect(live()).toMatchObject({ host: 'a.example', port: 8188, token: A });
  expect(peekSecret(key)).toBe(A);
  await save();
  await act(async () => {
    const confirm = change().onConfirm;
    await Promise.all([confirm(), confirm()]);
  });
  expect(tree.root.findByType(Sheet).props.open).toBe(false);
  expect(live().token).toBeUndefined();
  expect(live().tokenSlot).toBeTruthy();
  expect(peekSecret(key)).toBeUndefined();
  expect(showToast.info).toHaveBeenCalledTimes(1);
  act(() => editRef.current!.present());
  act(() => keyRow().onOpen());
  expect(mockOpen.mock.calls[0][0]).toBe(serverSecretId(id, live().tokenSlot));
});

it('keeps the saved token and its position when only the name changes', async () => {
  beginEdit();
  field('connection-name', 'Renamed');
  expect(keyRow().id).toBe(key);
  await save();
  expect(change().isOpen).toBe(false);
  expect(live()).toMatchObject({ name: 'Renamed', token: A });
  expect(live().tokenSlot).toBeUndefined();
  expect(peekSecret(key)).toBe(A);
});

it('preserves the connection, draft and key on persistence failure and lets the user retry', async () => {
  beginEdit();
  field('connection-host', 'b.example');
  await save();
  jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('disk'));
  await act(async () => change().onConfirm());
  expect(live()).toMatchObject({ host: 'a.example', token: A });
  expect(peekSecret(key)).toBe(A);
  expect(tree.root.findByType(Notice).props.title).toBe('Connection not saved');
  expect(tree.root.findByProps({ testID: 'connection-host' }).props.value).toBe('b.example');
  expect(showToast.info).not.toHaveBeenCalled();
  await save();
  await act(async () => change().onConfirm());
  expect(live().host).toBe('b.example');
  expect(live().token).toBeUndefined();
});

it('never executes an old change-address confirmation against a newer destination', async () => {
  beginEdit();
  field('connection-host', 'b.example');
  await save();
  const confirm = change().onConfirm;
  await act(async () => {
    await store().updateServer(id, { host: 'c.example' });
  });
  await act(async () => confirm());
  expect(live().host).toBe('c.example');
  expect(showToast.info).not.toHaveBeenCalled();
});

it.each([
  ['host', 'b.example'],
  ['port', 'a.example:8189'],
])('clears the pending Add server token when %s changes, including late callbacks', async (name, value) => {
  const hold = await beginAdd();
  expect(tree.root.findByProps({ testID: 'add-server-token' }).props.secureTextEntry).toBe(true);
  field('add-server-host', value);
  act(() => hold(A));
  expect(tree.root.findAllByProps({ testID: 'add-server-token' })).toHaveLength(0);
  expect(tree.root.findByType(Notice).props.title).toBe('Address changed');
  await act(async () => tree.root.findByProps({ testID: 'add-server-save' }).props.onPress());
  expect(probeScheme).toHaveBeenCalledWith(name === 'host' ? 'b.example' : 'a.example', name === 'port' ? 8189 : 8188);
  expect(storeKey).not.toHaveBeenCalled();
  expect(store().servers[1].token).toBeUndefined();
});
it('retains the pending Add server token when only a name changes', async () => {
  await beginAdd();
  field('add-server-name', 'New name');
  await act(async () => tree.root.findByProps({ testID: 'add-server-save' }).props.onPress());
  expect(storeKey).toHaveBeenCalledWith(serverSecretId(store().servers[1].id), A);
});

it('reads the clipboard only on Paste address, ignoring a late result after typing and a later opening', async () => {
  const ref = createRef<AddServerModalRef>();
  act(() => {
    tree = create(<AddServerModal ref={ref} />);
  });
  act(() => ref.current!.present());
  expect(Clipboard.getStringAsync).not.toHaveBeenCalled();
  expect(tree.root.findAllByProps({ testID: 'add-server-port' })).toHaveLength(0);
  const host = () => tree.root.findByProps({ testID: 'add-server-host' }).props;
  const paste = () => tree.root.findByProps({ testID: 'add-server-paste' }).props.onPress();
  const submit = () => tree.root.findByProps({ testID: 'add-server-save' }).props.onPress();
  await act(async () => submit());
  expect(host().error).toBe('Host is required');
  for (const late of ['typing', 'reopen']) {
    let resolve!: (v: string) => void;
    jest.mocked(Clipboard.getStringAsync).mockImplementationOnce(
      () =>
        new Promise<string>((r) => {
          resolve = r;
        }),
    );
    let request!: Promise<void>;
    act(() => {
      request = paste();
    });
    if (late === 'typing') field('add-server-host', 'render.local');
    else {
      act(() => tree.root.findByType(Sheet).props.onClose());
      act(() => ref.current!.present());
    }
    await act(async () => {
      resolve('other.local:8190');
      await request;
    });
    expect(host().value).toBe(late === 'typing' ? 'render.local' : '');
  }
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce('https://old:token@sample.local:8443');
  await act(async () => paste());
  expect(host().value).toBe('');
  expect(host().error).not.toContain('token@');
  jest.mocked(Clipboard.getStringAsync).mockResolvedValueOnce('https://studio.local:8443/');
  await act(async () => paste());
  jest.mocked(probeScheme).mockResolvedValueOnce(null);
  await act(async () => submit());
  expect(probeScheme).toHaveBeenCalledWith('studio.local', 8443, true);
  expect(tree.root.findByProps({ testID: 'add-server-save' }).props.children).toBe('Save offline');
  await act(async () => submit());
  expect(probeScheme).toHaveBeenCalledTimes(1);
  await act(async () => {
    await useServersStore.persist.rehydrate();
  });
  expect(store().servers[1]).toMatchObject({ name: 'Studio', host: 'studio.local', port: 8443, useSSL: 'Always' });
});

it('reserves every connection verb on the same button before probing or offering offline save', async () => {
  await beginAdd();
  let offline!: () => void;
  jest.mocked(probeScheme).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        offline = () => resolve(null);
      }),
  );
  const findButton = () => tree.root.findByProps({ testID: 'add-server-save' });
  const button = findButton();
  const verbs = ['Connect', 'Checking…', 'Save offline'];
  const check = (label: string) => {
    expect(findButton()).toBe(button);
    expect(button.props).toMatchObject({ children: label, fill: true, loading: label === 'Checking…', reserve: verbs });
  };
  check('Connect');
  let request!: Promise<void>;
  act(() => {
    request = button.props.onPress();
  });
  check('Checking…');
  await act(async () => {
    offline();
    await request;
  });
  check('Save offline');
  const warning = tree.root.findByProps({ accessibilityRole: 'alert' });
  expect(warning.props.accessibilityLabel).toContain('Check the address or save it offline');
  field('add-server-host', 'b.example');
  check('Connect');
  expect(tree.root.findAllByProps({ accessibilityRole: 'alert' })).toHaveLength(0);
  expect(probeScheme).toHaveBeenCalledTimes(1);
  expect(store().servers).toHaveLength(1);
});

it('waits for the connection write, retaining the draft on failure without storing a credential', async () => {
  await beginAdd();
  const submit = () => tree.root.findByProps({ testID: 'add-server-save' }).props.onPress();
  let reject!: (e: Error) => void;
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(
    () =>
      new Promise<void>((_, r) => {
        reject = r;
      }),
  );
  let request!: Promise<void>;
  await act(async () => {
    request = submit();
  });
  expect(tree.root.findByType(Sheet).props.open).toBe(true);
  expect(storeKey).not.toHaveBeenCalled();
  await act(async () => {
    reject(new Error('disk'));
    await request;
  });
  expect(store().servers.map((s) => s.id)).toEqual([id]);
  expect(tree.root.findByProps({ testID: 'add-server-host' }).props.value).toBe('a.example');
  expect(tree.root.findByProps({ testID: 'add-server-token' }).props.value).toBe(A);
  await act(async () => submit());
  expect(storeKey).toHaveBeenCalledTimes(1);
  expect(store().servers).toHaveLength(2);
  expect(await AsyncStorage.getItem('servers-storage')).not.toContain(A);
});

it('rejects only a duplicate of the same name and authority without probing it', async () => {
  await beginAdd();
  field('add-server-name', ' studio ');
  const submit = () => tree.root.findByProps({ testID: 'add-server-save' }).props.onPress();
  await act(submit);
  expect(probeScheme).not.toHaveBeenCalled();
  expect(tree.root.findByProps({ testID: 'add-server-name' }).props.error).toContain('already in use');
  expect(store().servers).toHaveLength(1);
  field('add-server-name', 'Loft');
  await act(submit);
  expect(store().servers.map((s) => s.name)).toEqual(['Studio', 'Loft']);
});

it('rechecks uniqueness when a new connection is saved while the probe is pending', async () => {
  await beginAdd();
  jest.mocked(probeScheme).mockImplementationOnce(async () => {
    store().addServer({ name: 'New', host: 'a.example', port: 8188, useSSL: 'Auto' });
    return 'http';
  });
  await act(async () => tree.root.findByProps({ testID: 'add-server-save' }).props.onPress());
  expect(store().servers).toHaveLength(2);
  expect(tree.root.findByProps({ testID: 'add-server-name' }).props.error).toContain('already in use');
  expect(storeKey).not.toHaveBeenCalled();
});

it('keeps the confirmed host and never presents the old token at a new destination on retry', async () => {
  beginEdit();
  field('connection-host', 'https://alt.example:8443');
  await save();
  jest.mocked(probeScheme).mockResolvedValueOnce(null);
  await act(async () => change().onConfirm());
  const button = () => tree.root.findByProps({ testID: 'connection-save' });
  expect(button().props.children).toBe('Save offline');
  expect(tree.root.findAllByType(KeyRow)).toHaveLength(0);
  expect(live().host).toBe('a.example');
  expect(peekSecret(key)).toBe(A);
  await act(async () => tree.root.findByProps({ children: 'Try again' }).props.onPress());
  expect(probeScheme).toHaveBeenCalledTimes(2);
  expect(probeScheme).toHaveBeenLastCalledWith('alt.example', 8443, true);
  expect(live()).toMatchObject({ host: 'alt.example', useSSL: 'Always' });
  expect(peekSecret(key)).toBeUndefined();
});

it('allows retry and offline save only for the probed destination and validates a changed draft again', async () => {
  beginEdit();
  field('connection-host', 'offline.example');
  await save();
  jest.mocked(probeScheme).mockResolvedValueOnce(null);
  await act(async () => change().onConfirm());
  const commit = () => tree.root.findByProps({ testID: 'connection-save' }).props;
  expect(commit().children).toBe('Save offline');
  field('connection-host', 'offline2.example');
  expect(commit().children).toBe('Save changes');
  await save();
  expect(change().isOpen).toBe(true);
  jest.mocked(probeScheme).mockResolvedValueOnce(null);
  await act(async () => change().onConfirm());
  await save();
  expect(probeScheme).toHaveBeenCalledTimes(2);
  expect(live()).toMatchObject({ host: 'offline2.example', status: 'offline' });
});
