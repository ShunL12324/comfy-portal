import { createRef, type ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetch } from 'expo/fetch';
import { EditServerModal, type EditServerModalRef } from '@/features/server/components/edit-server-modal';
import { useServersStore } from '@/features/server/stores/server-store';
import { KeyRow } from '@/features/keys/components/key-row';
import { KeySheet } from '@/features/keys/components/key-sheet';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { storeKey, testKey } from '@/features/keys/services/keys';
import { serverSecretId, type SecretId } from '@/services/secrets/catalog';
import { injectServerTokens } from '@/services/secrets/migrate';
import { loadSecrets, resetVaultMemory } from '@/services/secrets/vault';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { resetKeys, seedKeys } from '../../../support/keys';

jest.mock('@/services/secure-store', () => jest.requireActual('../../../support/fake-keychain').secureStoreModule);
jest.mock('@/features/server/utils/server-sync', () => ({}));
jest.mock('@/services/server-scheme', () => ({
  resolveScheme: async () => 'https',
  seedScheme: jest.fn(),
  probeScheme: async () => 'https',
}));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn() }));
jest.mock('@/utils/uuid', () => {
  let next = 0;
  return { generateUUID: () => 'location-' + ++next };
});
jest.mock('@/utils/toast', () => ({ showToast: { info: jest.fn(), error: jest.fn(), success: jest.fn() } }));
jest.mock('@/constants/icons', () => ({}));
jest.mock('@/components/ui/view', () => ({ View: 'View' }));
jest.mock('@/components/ui/design-system/notice', () => ({ Notice: 'Notice' }));
jest.mock('@/components/ui/design-system/primitives', () => ({
  Action: 'Action',
  Copy: 'Copy',
  FieldLabel: 'FieldLabel',
  Row: 'Row',
  ActionRow: 'ActionRow',
  useDesign: () => jest.requireActual('@/constants/design-tokens').designColors.light,
}));
jest.mock('@/components/ui/design-system/sheet-content', () => ({
  ContentGroup: 'ContentGroup',
  ProgressLine: 'ProgressLine',
  Property: 'Property',
  PropertyList: 'PropertyList',
}));
jest.mock('@/components/ui/design-system/overlays', () => ({
  Sheet: ({ open, children, footer }: { open: boolean; children?: ReactNode; footer?: ReactNode }) =>
    open ? (
      <>
        {children}
        {footer}
      </>
    ) : null,
  SheetOption: 'Option',
  SheetActions: 'SheetActions',
  DestructiveAction: 'DestructiveAction',
  useDiscardGuard: (_dirty: boolean, close: () => void) => ({ request: close, confirm: null }),
}));
jest.mock('@/components/self-ui/confirm-dialog', () => ({ ConfirmDialog: 'ConfirmDialog' }));
jest.mock('@/components/self-ui/form-input/bottom-sheet-form-input', () => ({ BottomSheetFormInput: 'Input' }));
jest.mock('@/features/server/components/remove-connection-description', () => ({
  RemoveConnectionDescription: () => null,
}));
jest.mock('@/features/keys/components/key-row', () => ({ KeyRow: 'KeyRow', KeyTile: 'KeyTile' }));

const id = 'studio';
const original = serverSecretId(id);
const a = 'fake-studio-first';
const b = 'fake-studio-second';
const live = () => useServersStore.getState().servers[0];
const edit = createRef<EditServerModalRef>();
let tree: ReactTestRenderer;
const panel = () => tree.root.findByType(KeySheet);
const addressChange = () =>
  tree.root.findAllByType(ConfirmDialog).find((dialog) => dialog.props.title === 'Change server address?')!.props;
const show = () => act(() => edit.current!.present());
const pressTest = () =>
  panel()
    .findAllByType('Option' as any)
    .find((button) => button.props.label === 'Test again')!.props.onPress as () => void;
const alter = (host: string) => {
  act(() => tree.root.findByProps({ testID: 'connection-host' }).props.onChangeText(host));
  act(() => tree.root.findByProps({ testID: 'connection-save' }).props.onPress());
  expect(addressChange().isOpen).toBe(true);
};
const confirm = () => act(async () => addressChange().onConfirm());

async function restart() {
  resetVaultMemory();
  await useServersStore.persist.rehydrate();
  await useKeyIndexStore.persist.rehydrate();
  await loadSecrets(Object.keys(useKeyIndexStore.getState().entries) as SecretId[]);
  injectServerTokens();
}
const calls = () =>
  jest.mocked(fetch).mock.calls.map(([url, options]) => {
    const token = (options!.headers as Headers).get('Authorization');
    return [url, token === 'Bearer ' + a ? 'A' : token === 'Bearer ' + b ? 'B' : token ? 'unexpected' : 'none'];
  });

beforeEach(async () => {
  jest.clearAllMocks();
  await Promise.all([useServersStore.persist.rehydrate(), useKeyIndexStore.persist.rehydrate()]);
  resetKeys();
  await seedKeys({ [original]: a });
  useServersStore.setState({
    servers: [{ id, name: 'Studio', host: 'a.test', port: 8188, useSSL: 'Always', status: 'online', token: a }],
  });
  jest.mocked(fetch).mockResolvedValue({ ok: true, status: 200 } as Awaited<ReturnType<typeof fetch>>);
  act(() => {
    tree = create(<EditServerModal ref={edit} serverId={id} />);
  });
  show();
  act(() => tree.root.findByType(KeyRow).props.onOpen());
});
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
});

test.each(['cancel', 'failure'])(
  'an open token panel still tests A after an address change ends in %s, including on restart',
  async (how) => {
    const opened = panel();
    const test = pressTest();
    alter('b.test');
    if (how === 'cancel') act(() => addressChange().onClose());
    else {
      jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Cannot save'));
      await confirm();
    }
    expect(panel()).toBe(opened);
    expect(live().host).toBe('a.test');
    expect(live().token === a).toBe(true);
    await act(async () => test());
    await act(async () => restart());
    expect(live().token === a).toBe(true);
    await act(async () => testKey(original).then(() => undefined));
    expect(calls()).toEqual([
      ['https://a.test:8188/system_stats', 'A'],
      ['https://a.test:8188/system_stats', 'A'],
    ]);
  },
);

test('the original open panel cannot touch B or a fresh A even when its address and token match again', async () => {
  const opened = panel();
  const oldTest = pressTest();
  const oldRemove = panel().findByType(ConfirmDialog).props.onConfirm;
  alter('b.test');
  await confirm();
  expect(panel()).toBe(opened);
  expect(live().host).toBe('b.test');
  expect(live().token).toBeUndefined();
  expect(panel().findByProps({ accessibilityRole: 'alert' }).props.children).toMatch(/connection changed/);
  const second = serverSecretId(id, live().tokenSlot);
  await act(async () => {
    await storeKey(second, b);
    await restart();
    oldTest();
    oldRemove();
  });
  expect(calls()).toEqual([]);
  expect(live().token === b).toBe(true);
  await act(async () => testKey(second).then(() => undefined));
  show();
  alter('a.test');
  await confirm();
  expect(live().token).toBeUndefined();
  const third = serverSecretId(id, live().tokenSlot);
  expect(new Set([original, second, third]).size).toBe(3);
  await act(async () => {
    await storeKey(third, a);
    await restart();
    oldTest();
    oldRemove();
  });
  expect(panel()).toBe(opened);
  expect(live().token === a).toBe(true);
  expect(panel().findByProps({ accessibilityRole: 'alert' })).toBeDefined();
  expect(calls()).toEqual([['https://b.test:8188/system_stats', 'B']]);
  await act(async () => testKey(third).then(() => undefined));
  expect(calls()).toEqual([
    ['https://b.test:8188/system_stats', 'B'],
    ['https://a.test:8188/system_stats', 'A'],
  ]);
});
