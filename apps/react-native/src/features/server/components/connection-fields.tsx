import { BottomSheetFormInput } from '@/components/self-ui/form-input/bottom-sheet-form-input';
import { Action, Copy, FieldLabel } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { Clipboard as Paste } from '@/constants/icons';
import * as Clipboard from 'expo-clipboard';
import { useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useServersStore } from '../stores/server-store';
import type { Server } from '../types';
import { probeScheme } from '@/services/server-scheme';
import { MAX_SERVER_NAME, emptyConnection, validateConnection, type ConnectionDraft } from '../utils/connection-form';

export function checkDestination({ host, port, useSSL }: Pick<Server, 'host' | 'port' | 'useSSL'>) {
  return useSSL === 'Always' ? probeScheme(host, port, true) : probeScheme(host, port);
}

export function useConnectionDraft() {
  const [initial, setInitial] = useState(emptyConnection);
  const [draft, setDraft] = useState(emptyConnection);
  const [errors, setErrors] = useState<Partial<ConnectionDraft>>({});
  const dirty = initial.name !== draft.name || initial.host !== draft.host;
  const revision = useRef(0);
  const cancelPaste = () => {
    revision.current++;
  };
  useLayoutEffect(() => cancelPaste, []);
  function reset(next: ConnectionDraft) {
    cancelPaste();
    setInitial(next);
    setDraft(next);
    setErrors({});
  }
  function edit(key: keyof ConnectionDraft, value: string) {
    cancelPaste();
    setDraft((current) => ({ ...current, [key]: value }));
    setErrors((current) => ({ ...current, [key]: '' }));
  }
  function conflict(connection: Pick<Server, 'name' | 'host' | 'port' | 'useSSL'>, exceptId?: string) {
    const duplicate = useServersStore
      .getState()
      .servers.some(
        (item) =>
          item.id !== exceptId &&
          item.name.trim().toLowerCase() === connection.name.trim().toLowerCase() &&
          item.host.toLowerCase() === connection.host.toLowerCase() &&
          item.port === connection.port &&
          item.useSSL === connection.useSSL,
      );
    if (duplicate) setErrors({ name: 'That name is already in use at this address. Choose another name.' });
    return duplicate;
  }
  function validate(exceptId?: string) {
    cancelPaste();
    const result = validateConnection(draft);
    setErrors(result.errors);
    if (result.connection && conflict(result.connection, exceptId)) return;
    return result.connection;
  }
  async function paste(change: (address: string) => void) {
    const visit = ++revision.current;
    const error = (host: string) => setErrors((previous) => ({ ...previous, host }));
    try {
      const value = (await Clipboard.getStringAsync()).trim();
      if (revision.current !== visit) return;
      if (!value) return error('Clipboard is empty.');
      const parsed = validateConnection({ host: value, name: '' });
      if (!parsed.connection) return error('Copy a host and port, without credentials, paths or query parameters.');
      change(value);
    } catch {
      if (revision.current === visit) error('Could not read the clipboard. Enter the address instead.');
    }
  }
  return { draft, errors, dirty, reset, edit, validate, conflict, paste, cancelPaste };
}

export function ConnectionFields({
  form,
  prefix,
  disabled = false,
  onEdit,
}: {
  form: ReturnType<typeof useConnectionDraft>;
  prefix: 'add-server' | 'connection';
  disabled?: boolean;
  onEdit?: (key: keyof ConnectionDraft) => void;
}) {
  const hint = validateConnection({ host: form.draft.host, name: '' }).connection?.name;
  const field = (key: keyof ConnectionDraft) => ({
    testID: prefix + '-' + key,
    value: form.draft[key],
    error: form.errors[key],
    editable: !disabled,
    onChangeText: (value: string) => {
      if (disabled) return;
      if (value !== form.draft[key]) onEdit?.(key);
      form.edit(key, value);
    },
  });
  const host = field('host');
  return (
    <>
      <View style={{ gap: t.layout.related }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.layout.status }}>
          <FieldLabel>Host</FieldLabel>
        </View>
        <View>
          <BottomSheetFormInput
            {...host}
            accessibilityLabel="Host"
            placeholder="studio.local:8188"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            textContentType="URL"
            inputStyle={{ height: t.height.field, paddingRight: t.height.touch + t.layout.field }}
          />
          <View style={{ position: 'absolute', top: (t.height.field - t.height.touch) / 2, right: t.layout.label }}>
            <Action
              testID={prefix + '-paste'}
              kind="text"
              label="Paste address"
              disabled={disabled}
              icon={Paste}
              onPress={() => form.paste(host.onChangeText)}
            />
          </View>
        </View>
      </View>
      <View style={{ gap: t.layout.related }}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: t.layout.status }}>
          <FieldLabel>Name</FieldLabel>
          <Copy size="label" muted>
            Optional
          </Copy>
        </View>
        <BottomSheetFormInput
          {...field('name')}
          accessibilityLabel="Name, optional"
          placeholder={hint || 'Studio'}
          maxLength={MAX_SERVER_NAME}
          inputStyle={{ height: t.height.field }}
        />
      </View>
    </>
  );
}

export function OfflineConnection({ onRetry, disabled }: { onRetry: () => void; disabled: boolean }) {
  return (
    <View style={{ gap: t.layout.label, alignItems: 'flex-start' }}>
      <Copy
        size="label"
        accessibilityLiveRegion="assertive"
        accessibilityRole="alert"
        accessibilityLabel="Couldn’t reach this server. Check the address or save it offline."
      >
        Couldn’t reach this server. Check the address or save offline.
      </Copy>
      <Action kind="text" onPress={onRetry} disabled={disabled}>
        Try again
      </Action>
    </View>
  );
}
