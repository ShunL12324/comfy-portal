import { BottomSheetFormInput } from '@/components/self-ui/form-input/bottom-sheet-form-input';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Notice } from '@/components/ui/design-system/notice';
import { designTokens as t } from '@/constants/design-tokens';
import { Action, FieldLabel } from '@/components/ui/design-system/primitives';
import { useServersStore } from '@/features/server/stores/server-store';
import { storeKey } from '@/features/keys/services/keys';
import { serverSecretId } from '@/services/secrets/catalog';
import { Plus, X } from '@/constants/icons';
import { showToast } from '@/utils/toast';
import { forwardRef, memo, useImperativeHandle, useRef, useState, useLayoutEffect } from 'react';
import { View } from 'react-native';
import { ConnectionFields, useConnectionDraft, OfflineConnection, checkDestination } from './connection-fields';
import { emptyConnection } from '../utils/connection-form';

export interface AddServerModalRef {
  present: () => void;
}

const AddServerModalSheet = forwardRef<
  AddServerModalRef,
  { onAdded?: (serverId: string) => void; onDismiss?: () => void }
>(({ onAdded, onDismiss }, ref) => {
  const added = useRef<string | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const form = useConnectionDraft();
  const [token, setToken] = useState('');
  const [tokenCleared, setTokenCleared] = useState(false);
  const [checking, setChecking] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [inputId, setInputId] = useState<number>();
  const revision = useRef(0);
  const tokenVisit = useRef(0);
  const saving = useRef(false);
  const dirty = form.dirty || !!token;
  useLayoutEffect(
    () => () => {
      revision.current++;
      tokenVisit.current++;
    },
    [],
  );
  const forgetToken = () => {
    tokenVisit.current++;
    setToken('');
    setInputId(undefined);
  };
  const close = () => {
    revision.current++;
    tokenVisit.current++;
    form.cancelPaste();
    setOpen(false);
  };
  useImperativeHandle(ref, () => ({
    present: () => {
      if (open || saving.current) return;
      revision.current++;
      form.reset(emptyConnection);
      forgetToken();
      setTokenCleared(false);
      setUnreachable(false);
      setOpen(true);
    },
  }));

  const save = async (retry = false) => {
    if (!open || saving.current) return;
    const current = ++revision.current;
    const connection = form.validate();
    if (!connection) return;
    saving.current = true;
    setChecking(true);
    try {
      const reachable = (unreachable && !retry) || (await checkDestination(connection));
      if (current !== revision.current) return;
      if (!reachable) {
        setUnreachable(true);
        return;
      }
      if (form.conflict(connection)) return;
      const id = await useServersStore.getState().saveConnection(connection);
      // A draft credential is never written to the server list, even on the first save.
      if (token.trim())
        await storeKey(serverSecretId(id), token.trim()).catch(() =>
          showToast.error('Token not saved', 'Add it again from Edit connection.'),
        );
      if (current !== revision.current) return;
      added.current = id;
      close();
    } catch {
      if (current === revision.current) showToast.error('Could not add connection', 'Check the address and try again.');
    } finally {
      saving.current = false;
      setChecking(false);
    }
  };
  return (
    <>
      <Sheet
        open={open}
        title="Add connection"
        onClose={close}
        stackBehavior="push"
        onDismiss={() => {
          forgetToken();
          const id = added.current;
          added.current = undefined;
          if (id) onAdded?.(id);
          onDismiss?.();
        }}
        footer={
          <Action
            testID="add-server-save"
            kind="primary"
            fill
            loading={checking}
            reserve={['Connect', 'Checking…', 'Save offline']}
            onPress={() => save()}
          >
            {checking ? 'Checking…' : unreachable ? 'Save offline' : 'Connect'}
          </Action>
        }
        dirty={dirty}
        dismissible={!checking}
      >
        <ConnectionFields
          form={form}
          prefix="add-server"
          disabled={checking}
          onEdit={(key) => {
            revision.current++;
            if (key === 'host') {
              setUnreachable(false);
              if (token) setTokenCleared(true);
              forgetToken();
            }
          }}
        />
        {inputId === undefined ? (
          <View style={{ alignItems: 'flex-start' }}>
            <Action
              kind="text"
              testID="add-server-token-add"
              icon={Plus}
              disabled={checking}
              onPress={() => {
                form.cancelPaste();
                setTokenCleared(false);
                setInputId(++tokenVisit.current);
              }}
            >
              Add token
            </Action>
          </View>
        ) : (
          <View style={{ gap: t.layout.label }}>
            <FieldLabel>Token</FieldLabel>
            <View>
              <BottomSheetFormInput
                key={inputId}
                testID="add-server-token"
                accessibilityLabel="Token"
                secureTextEntry
                value={token}
                autoFocus
                editable={!checking}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="off"
                placeholder="Token"
                inputStyle={{ height: t.height.field, paddingRight: t.height.touch + t.layout.field }}
                onChangeText={(value) => {
                  if (tokenVisit.current !== inputId || saving.current) return;
                  setToken(value);
                }}
              />
              <View style={{ position: 'absolute', top: (t.height.field - t.height.touch) / 2, right: t.layout.label }}>
                <Action icon={X} label="Remove token" kind="text" disabled={checking} onPress={forgetToken} />
              </View>
            </View>
          </View>
        )}
        {tokenCleared && (
          <Notice tone="info" title="Address changed">
            Add a new token if this address needs one.
          </Notice>
        )}
        {unreachable && <OfflineConnection onRetry={() => save(true)} disabled={checking} />}
      </Sheet>
    </>
  );
});
AddServerModalSheet.displayName = 'AddServerModal';
export const AddServerModal = memo(AddServerModalSheet);
