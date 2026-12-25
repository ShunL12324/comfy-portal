import { Notice } from '@/components/ui/design-system/notice';
import { keyEntry, useKeyEntry } from '@/features/keys/stores/key-index-store';
import type { Server as Connection } from '@/features/server/types';
import { sameConnection, sameServerAddress } from '@/features/server/utils/connection-identity';
import { KeyRow } from '@/features/keys/components/key-row';
import { useKeySheet } from '@/features/keys/components/key-sheet';
import { describeKey } from '@/features/keys/utils/describe-key';
import { serverSecretId } from '@/services/secrets/catalog';
import { KeyRound, Trash2 } from '@/constants/icons';
import { showToast } from '@/utils/toast';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { designTokens as t } from '@/constants/design-tokens';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { View } from '@/components/ui/view';
import { useServersStore } from '@/features/server/stores/server-store';
import { RemoveConnectionDescription } from '@/features/server/components/remove-connection-description';
import { forwardRef, memo, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { ConnectionFields, useConnectionDraft, OfflineConnection, checkDestination } from './connection-fields';
import { displayAddress, legacyConnectionNotice, validateConnection } from '../utils/connection-form';

type Address = Pick<Connection, 'host' | 'port' | 'useSSL'>;
type SavedConnection = Address & Pick<Connection, 'name' | 'tokenSlot'>;
type Change = {
  connection: Address & { name: string };
  hasToken: boolean;
  current: () => boolean;
};

interface EditServerModalProps {
  serverId: string;
  onRemoved?: () => void;
}

export interface EditServerModalRef {
  present: () => void;
  confirm: () => void;
}

const EditServerModalSheet = forwardRef<EditServerModalRef, EditServerModalProps>(({ serverId, onRemoved }, ref) => {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<Connection>();
  const [original, setOriginal] = useState<SavedConnection>();
  const [changing, setChanging] = useState<Change>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const saveLock = useRef(false);
  const removeLock = useRef(false);
  const server = useServersStore((state) => state.servers.find((item) => item.id === serverId));
  const form = useConnectionDraft();
  const close = () => {
    form.cancelPaste();
    setOpen(false);
  };
  const [offline, setOffline] = useState(false);
  const [removing, setRemoving] = useState(false);
  const keySheet = useKeySheet();
  const tokenId = serverSecretId(serverId, server?.tokenSlot);
  const entry = useKeyEntry(tokenId);
  const hasToken = !!server?.token || !!entry;
  const draft = validateConnection(form.draft).connection;
  const addressChanged =
    !server || !draft || (form.draft.host !== displayAddress(server) && !sameServerAddress(draft, server));
  const liveServer = () => useServersStore.getState().servers.find((item) => item.id === serverId);
  const stale =
    !server ||
    !original ||
    !sameServerAddress(original, server) ||
    original.tokenSlot !== server.tokenSlot ||
    original.name !== server.name;
  const outdated = 'This connection changed. Reopen it to review the new address.';
  const serverName = form.draft.name.trim() || server?.name;
  const notice = legacyConnectionNotice(server?.cloud);
  const tokenAvailable = useRef(false);
  useLayoutEffect(() => {
    tokenAvailable.current = open && !saving && !stale && !addressChanged;
  }, [open, saving, stale, addressChanged]);

  useImperativeHandle(ref, () => ({
    present: () => {
      if (!server || saveLock.current) return;
      const { name, host, port, useSSL, tokenSlot } = server;
      setOffline(false);
      setOriginal({ name, host, port, useSSL, tokenSlot });
      setChanging(undefined);
      setError('');
      form.reset({ name: server.name, host: displayAddress(server) });
      setOpen(true);
    },
    confirm: () => setConfirming(server),
  }));

  const commit = async (change: Change, retry = false) => {
    if (saveLock.current) return;
    if (!change.current()) {
      setChanging(undefined);
      setError(outdated);
      return;
    }
    saveLock.current = true;
    setSaving(true);
    setError('');
    try {
      // Check only the new authority. Never probe using the old credential.
      const reachable = (offline && !retry) || (await checkDestination(change.connection));
      if (!change.current()) {
        setError(outdated);
        return;
      }
      if (!reachable) {
        setOffline(true);
        return;
      }
      if (form.conflict(change.connection, serverId)) return;
      const saved = await useServersStore.getState().updateServer(serverId, change.connection);
      if (!saved) {
        setError('Could not save this connection. Review the address and try again.');
        return;
      }
      close();
      if (change.hasToken && addressChanged)
        showToast.info('Address changed', 'Add a new token in Connection if needed.');
    } catch {
      setError('Could not save this connection. Try again.');
    } finally {
      saveLock.current = false;
      setSaving(false);
      setChanging(undefined);
    }
  };
  const save = (retry = false) => {
    const connection = form.validate(serverId);
    if (!connection || saveLock.current) return;
    if (!server || stale) {
      setError(outdated);
      return;
    }
    const change: Change = {
      connection: addressChanged ? connection : { ...connection, useSSL: server.useSSL },
      hasToken,
      current: () => {
        const latest = liveServer();
        return sameConnection(latest, server) && latest?.name === server.name && keyEntry(tokenId) === entry;
      },
    };
    if (addressChanged && !offline) setChanging(change);
    else return commit(change, retry);
  };
  const remove = async () => {
    if (removeLock.current || saveLock.current) return;
    if (!confirming || !sameConnection(confirming, liveServer()) || confirming.name !== liveServer()?.name) {
      setConfirming(undefined);
      showToast.error('Connection changed', 'Reopen it before removing.');
      return;
    }
    removeLock.current = true;
    setRemoving(true);
    try {
      if (!(await useServersStore.getState().removeServer(serverId))) throw new Error('Removal failed');
      setConfirming(undefined);
      close();
      showToast.success('Connection removed');
      onRemoved?.();
    } catch {
      showToast.error('Could not remove connection', 'Try again.');
    } finally {
      setRemoving(false);
      removeLock.current = false;
    }
  };
  return (
    <>
      <Sheet
        open={open}
        onClose={close}
        stackBehavior="push"
        title="Edit connection"
        footer={
          <Action
            testID="connection-save"
            kind="primary"
            fill
            onPress={() => save()}
            disabled={saving || stale}
            loading={saving && !changing}
            reserve={['Save changes', 'Checking…', 'Save offline']}
          >
            {saving && !changing ? 'Checking…' : offline ? 'Save offline' : 'Save changes'}
          </Action>
        }
        dirty={form.dirty && !saving}
        dismissible={!saving && !changing && !confirming}
      >
        <ConnectionFields
          form={form}
          prefix="connection"
          disabled={saving}
          onEdit={(key) => {
            if (key === 'host') setOffline(false);
            setError('');
          }}
        />
        <View style={{ gap: t.layout.label }}>
          {addressChanged || stale ? (
            <Copy size="label" muted>
              {stale
                ? outdated
                : (hasToken ? 'The new address won’t use the saved token. ' : '') +
                  'Save the address before adding a token.'}
            </Copy>
          ) : (
            <KeyRow
              id={tokenId}
              icon={KeyRound}
              compact={hasToken ? 'Saved' : 'Add'}
              info={{ ...describeKey(tokenId, { serverName }), service: 'Token' }}
              onOpen={() => {
                if (tokenAvailable.current && !saveLock.current && sameConnection(server, liveServer())) {
                  keySheet.show(tokenId, { stackBehavior: 'push', serverName });
                }
              }}
            />
          )}
        </View>
        {!!error && <Notice title="Connection not saved">{error}</Notice>}
        {offline && <OfflineConnection onRetry={() => save(true)} disabled={saving || stale} />}
        {notice && (
          <Copy size="label" muted>
            {notice}
          </Copy>
        )}
        <SheetOption
          destructive
          icon={Trash2}
          label="Remove connection"
          disabled={saving || stale}
          onPress={() => setConfirming(server)}
        />
      </Sheet>
      {keySheet.element}
      <ConfirmDialog
        isOpen={!!changing}
        title="Change server address?"
        description={
          (changing?.hasToken ? 'The previous host’s token will be removed. ' : '') +
          (changing ? 'New address: ' + displayAddress(changing.connection) + '. ' : '') +
          'Existing results will stay on this device. Future requests use the new address.'
        }
        confirmText={changing?.hasToken ? 'Remove token and save' : 'Save address'}
        destructive={changing?.hasToken}
        loading={saving}
        onClose={() => setChanging(undefined)}
        onConfirm={() => changing && commit(changing)}
      />
      <ConfirmDialog
        isOpen={!!confirming}
        destructive
        title={confirming ? 'Remove ' + confirming.name + '?' : 'Remove connection?'}
        loading={removing}
        description={<RemoveConnectionDescription serverId={serverId} />}
        confirmText="Remove"
        onClose={() => {
          if (!removeLock.current) setConfirming(undefined);
        }}
        onConfirm={remove}
      />
    </>
  );
});

EditServerModalSheet.displayName = 'EditServerModal';
export const EditServerModal = memo(EditServerModalSheet);
