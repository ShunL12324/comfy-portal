import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking } from 'react-native';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { BottomSheetFormInput } from '@/components/self-ui/form-input/bottom-sheet-form-input';
import {
  DestructiveAction,
  Sheet,
  SheetOption,
  SheetActions,
  useDiscardGuard,
} from '@/components/ui/design-system/overlays';
import { useReceipt } from '@/components/ui/design-system/use-receipt';
import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { ProgressLine, Property, PropertyList, type MetaPart } from '@/components/ui/design-system/sheet-content';
import { View } from '@/components/ui/view';
import { designTokens as t } from '@/constants/design-tokens';
import { ArrowUpRight, CircleX, RefreshCw, KeyRound, Trash2 } from '@/constants/icons';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { secretKind, secretSubject, type SecretId } from '@/services/secrets/catalog';
import { formatDateTime } from '@/utils/format';
import { showToast } from '@/utils/toast';
import { useServersStore } from '@/features/server/stores/server-store';
import { removeKey, saveKey, serverTokenGuard, testKey, type CheckResult, type KeyContext } from '../services/keys';
import { useKeyEntry } from '../stores/key-index-store';
import { describeKey } from '../utils/describe-key';
import { creditText, keysUnencrypted, keyTone, keyWord, storedWhere } from '../utils/key-status';
import { displayAddress } from '@/features/server/utils/connection-form';

export interface KeySheetOptions {
  /** Open on the setup flow even when a key is saved: a door's "Replace key". */
  setup?: boolean;
  /** `push` when it opens over another sheet, so Cancel returns there. */
  stackBehavior?: 'push' | 'switch';
  /** What an AI key is tested against. */
  context?: KeyContext;
  /** A server token's server, by name. */
  serverName?: string;
  /** After a save or a removal: a door reloads what the key unlocks, the agent's card answers the model. */
  onChange?: (event: { saved: boolean; result?: CheckResult }) => void;
  /**
   * The form keeps the value instead of the vault, for a key whose owner doesn't exist yet (Add server's token):
   * Save hands it over untested, Remove drops it. The form stores it when it saves.
   */
  hold?: (value: string | undefined) => void;
  /** A custom endpoint's pending key belongs to this form until the provider is saved. */
  stage?: (draft: string, force: boolean) => Promise<CheckResult & { saved: boolean }>;
  discardStage?: () => void;
  /** With `hold`: the form already holds a value. */
  held?: boolean;
}

/**
 * Opens the key sheet over the current screen. Returns
 * `show(id, options)` and the element to render; one sheet at a time.
 */
export function useKeySheet() {
  const [state, setState] = useState<{ id: SecretId; options: KeySheetOptions; open: boolean; n: number } | null>(null);
  const sequence = useRef(0);
  const show = useCallback((id: SecretId, options: KeySheetOptions = {}) => {
    // Bind before setting state: the owner might change before the first render.
    const guarded =
      secretKind(id) === 'server' && !options.hold
        ? { ...options, context: { ...options.context, serverCurrent: serverTokenGuard(id) } }
        : options;
    setState({ id, options: guarded, open: true, n: ++sequence.current });
  }, []);
  const n = state?.n;
  const close = useCallback(
    () => setState((previous) => (previous && previous.n === n ? { ...previous, open: false } : previous)),
    [n],
  );
  const gone = useCallback(
    () => setState((previous) => (previous && previous.n === n && !previous.open ? null : previous)),
    [n],
  );
  const element = state ? (
    <KeySheet key={state.n} id={state.id} {...state.options} open={state.open} onClose={close} onDismiss={gone} />
  ) : null;
  return { show, element };
}

/**
 * The one sheet for every key. With no key saved it is the setup flow, a
 * Form: paste, then Save key, which tests first. With one saved it is its Details: the state, what it is for,
 * Test again, Replace and Remove. A saved value is write-only: nothing here shows, reveals or copies it; the
 * draft field stays masked even while editing.
 */
export function KeySheet({
  id,
  open,
  onClose,
  onDismiss,
  setup = false,
  stackBehavior = 'switch',
  context,
  serverName,
  onChange,
  hold,
  stage,
  discardStage,
  held = false,
}: KeySheetOptions & { id: SecretId; open: boolean; onClose: () => void; onDismiss?: () => void }) {
  const c = useDesign();
  const entry = useKeyEntry(id);
  const info = describeKey(id, { serverName });
  const server = secretKind(id) === 'server';
  const [target] = useState(() => (server && !hold ? (context?.serverCurrent ?? serverTokenGuard(id)) : undefined));
  const stale = useServersStore(() => !!target && !target());
  const owner = useServersStore((s) =>
    server && !hold ? s.servers.find((row) => row.id === secretSubject(id)) : undefined,
  );
  const checkContext = target ? { serverCurrent: target } : context;
  const active = () => open && (!target || target());
  const operation = useRef(false);
  // Replace from the details returns there on Cancel; a door's Replace closes, as it opened.
  const [mode, setMode] = useState<'setup' | 'details'>(entry && !setup ? 'details' : 'setup');
  const [fromDetails, setFromDetails] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState<'saving' | 'testing' | null>(null);
  const { receipt: verdict, show: showVerdict, clear: clearVerdict } = useReceipt<string>();
  const { receipt: pasted, show: showPasted, clear: clearPasted } = useReceipt();
  const pasteVersion = useRef(0);
  const invalidatePaste = useCallback(() => {
    pasteVersion.current++;
  }, []);
  const cancelPaste = useCallback(() => {
    invalidatePaste();
    clearPasted();
  }, [invalidatePaste, clearPasted]);
  useEffect(() => {
    if (!open || stale) cancelPaste();
    return invalidatePaste;
  }, [id, open, stale, cancelPaste, invalidatePaste]);
  const [refused, setRefused] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  // A held value has no details to show: nothing is stored or tested until the form saves.
  const inSetup = mode === 'setup' || !entry || !!hold;
  const set = hold ? held : !!entry;

  const cancelSetup = () => {
    if (busy) return;
    cancelPaste();
    if (fromDetails && entry) {
      setMode('details');
      setDraft('');
      setRefused(undefined);
      setFailure(undefined);
    } else onClose();
  };

  const dirty = !stale && inSetup && draft.trim().length > 0 && !busy;
  const cancelGuard = useDiscardGuard(dirty, cancelSetup);

  const save = async (force = false) => {
    if (operation.current || !active() || !draft.trim()) return;
    cancelPaste();
    if (hold) {
      hold(draft.trim());
      setDraft('');
      onClose();
      return;
    }
    operation.current = true;
    setBusy('saving');
    setFailure(undefined);
    try {
      const result = stage
        ? await stage(draft.trim(), force)
        : await saveKey(id, draft, { force, context: checkContext });
      if (!result.saved) {
        setRefused(result.detail);
        return;
      }
      setDraft('');
      onChange?.({ saved: true, result });
      onClose();
      if (stage) return showToast.info('Key ready', 'Save the provider to keep it for this endpoint.');
      showToast.success(
        `${info.short} saved`,
        result.state === 'untested' ? `${result.detail ?? 'It wasn’t checked.'} It’s saved as untested.` : undefined,
      );
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Couldn’t save the key. Try again.');
    } finally {
      operation.current = false;
      setBusy(null);
    }
  };

  const test = async () => {
    if (operation.current || !active()) return;
    operation.current = true;
    clearVerdict();
    setBusy('testing');
    setFailure(undefined);
    try {
      const result = await testKey(id, checkContext);
      if (!active()) return;
      if (result.state === 'valid') showVerdict('Connected');
      else showVerdict(result.state === 'untested' ? 'Unreachable' : 'Rejected');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Couldn’t test the key.');
    } finally {
      operation.current = false;
      setBusy(null);
    }
  };

  const remove = async () => {
    if (operation.current || !active()) return;
    operation.current = true;
    setRemoving(true);
    try {
      await removeKey(id, checkContext);
      setConfirming(false);
      onChange?.({ saved: false });
      onClose();
      showToast.success(`${info.short} removed`);
    } catch (error) {
      showToast.error('Couldn’t remove the key', error instanceof Error ? error.message : 'Try again.');
    } finally {
      operation.current = false;
      setRemoving(false);
    }
  };

  const paste = async () => {
    if (operation.current || !active()) return;
    cancelPaste();
    const revision = pasteVersion.current;
    const text = (await Clipboard.getStringAsync().catch(() => '')).trim();
    if (revision !== pasteVersion.current || !active()) return;
    if (!text) {
      setFailure('Clipboard is empty. Copy the key and try again.');
      return;
    }
    setFailure(undefined);
    showPasted(true);
    setDraft(text);
    setRefused(undefined);
  };

  const clearDraft = () => {
    cancelPaste();
    setDraft('');
    setFailure(undefined);
    setRefused(undefined);
  };
  const footnote = stage
    ? 'This key stays in this draft until you save the provider. Testing uses only the endpoint shown in Settings.'
    : hold
      ? `Kept in the ${storedWhere().split(' · ')[0]} on this device once you add the server. The agent never sees it.`
      : keysUnencrypted
        ? 'This browser has no keychain: the key is stored unencrypted in its storage.'
        : `Kept in the ${storedWhere().split(' · ')[0]} on this device. ${
            secretKind(id) === 'service'
              ? 'The agent can use it through the app but never sees it.'
              : 'The agent never sees it.'
          }`;

  let body: ReactNode;
  if (stale) {
    body = (
      <>
        <Copy accessibilityRole="alert">
          This connection changed or was removed. Reopen it to manage the current token.
        </Copy>
        <Action kind="secondary" onPress={onClose}>
          Go back
        </Action>
      </>
    );
  } else if (inSetup) {
    body = (
      <>
        <BottomSheetFormInput
          title={info.noun === 'token' ? 'Token' : 'API key'}
          value={draft}
          trailing={
            <Row style={{ alignItems: 'center' }}>
              {!!draft && (
                <Action kind="text" label="Clear entry" disabled={!!busy} icon={CircleX} onPress={clearDraft} />
              )}
              <Action kind="text" small reserve={['Paste', 'Pasted']} disabled={!!busy} onPress={() => void paste()}>
                {pasted ? 'Pasted' : 'Paste'}
              </Action>
            </Row>
          }
          onChangeText={(value: string) => {
            cancelPaste();
            setDraft(value);
            setRefused(undefined);
            setFailure(undefined);
          }}
          placeholder={set ? `Paste the new ${info.noun}` : `Paste your ${info.title}`}
          accessibilityLabel={`${info.title}, secure`}
          secureTextEntry
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          onSubmitEditing={() => void save()}
          // Mono for the value, never the placeholder: a placeholder is an example, in sans (decision 11.5).
          inputStyle={draft ? { fontFamily: t.font.mono } : undefined}
          error={refused}
        />
        {failure && (
          <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
            {failure}
          </Copy>
        )}
        <Copy size="label" muted>
          {footnote}
        </Copy>
        {info.keyPage && (
          <Action
            kind="text"
            small
            icon={ArrowUpRight}
            label={`${info.keyPage.label}, opens in the browser`}
            onPress={() =>
              void Linking.openURL(info.keyPage!.url).catch(() => showToast.error('Couldn’t open the provider page'))
            }
          >
            {info.keyPage.label}
          </Action>
        )}

        {refused && !hold ? (
          <SheetActions>
            <Action
              kind="secondary"
              fill
              disabled={!!busy}
              onPress={() => {
                setRefused(undefined);
              }}
            >
              Edit
            </Action>
            <Action kind="primary" fill loading={busy === 'saving'} onPress={() => void save(true)}>
              Save anyway
            </Action>
          </SheetActions>
        ) : (
          <SheetActions
            onCancel={() => {
              cancelPaste();
              cancelGuard.request();
            }}
            cancelDisabled={!!busy}
          >
            <Action
              kind="primary"
              fill
              reserve={[`Save ${info.noun}`, 'Checking…']}
              loading={busy === 'saving'}
              disabled={!draft.trim()}
              onPress={() => void save()}
            >
              {busy === 'saving' ? 'Checking…' : `Save ${info.noun}`}
            </Action>
          </SheetActions>
        )}
        {discardStage && (
          <DestructiveAction
            onPress={() => {
              discardStage();
              onClose();
            }}
          >
            Discard pending key
          </DestructiveAction>
        )}
        {hold && held && (
          <DestructiveAction
            onPress={() => {
              hold(undefined);
              onClose();
            }}
          >
            {`Remove ${info.noun}`}
          </DestructiveAction>
        )}
      </>
    );
  } else {
    const credit = creditText(entry.credit);
    body = (
      <>
        <ProgressLine
          state={keyTone(entry)}
          label={keyWord(entry)}
          detail={[
            ...(entry.lastFour ? [{ value: `ends ${entry.lastFour}` }] : []),
            entry.checkedAt ? { value: formatDateTime(new Date(entry.checkedAt)) } : 'Not checked',
          ]}
          sub={
            entry.detail ? [entry.detail] : ([entry.account, credit && { value: credit }].filter(Boolean) as MetaPart[])
          }
        />
        <PropertyList layout="facts">
          {owner && <Property label="Server" value={displayAddress(owner)} />}
          <Property label="Used for" value={info.usedFor} />
          <Property label="Agent" value={info.agent} />
          <Property label="Stored" value={storedWhere()} />
          <Property label="Added" value={formatDateTime(new Date(entry.addedAt))} mono />
        </PropertyList>
        {failure && (
          <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
            {failure}
          </Copy>
        )}
        <View>
          <SheetOption
            icon={RefreshCw}
            disabled={!!busy}
            label={busy === 'testing' ? 'Testing…' : (verdict ?? 'Test again')}
            onPress={() => void test()}
          />
          <SheetOption
            icon={KeyRound}
            disabled={!!busy}
            label={`Replace ${info.noun}`}
            onPress={() => {
              cancelPaste();
              setFromDetails(true);
              setMode('setup');
            }}
          />
          <SheetOption
            destructive
            icon={Trash2}
            disabled={!!busy}
            label={`Remove ${info.noun}`}
            onPress={() => setConfirming(true)}
          />
        </View>
      </>
    );
  }

  return (
    <>
      <Sheet
        open={open}
        onClose={() => {
          cancelPaste();
          onClose();
        }}
        onDismiss={onDismiss}
        stackBehavior={stackBehavior}
        title={stale || !inSetup ? info.title : `${set ? 'Replace' : 'Add'} ${info.title}`}
        meta={!stale && inSetup && server ? [info.service] : undefined}
        description={
          !stale && inSetup ? (
            <Copy style={{ ...t.studio.compact, lineHeight: t.leading.body }}>{info.power}</Copy>
          ) : undefined
        }
        dismissible={stale || (!busy && !removing)}
        dirty={dirty}
      >
        {/* A page may mark its inputs as outside a sheet; these are inside one. */}
        <BottomSheetProvider isInSheet>
          <View style={{ gap: t.layout.field }}>{body}</View>
        </BottomSheetProvider>
      </Sheet>
      {cancelGuard.confirm}
      <ConfirmDialog
        isOpen={confirming && !stale}
        destructive
        loading={removing}
        title={server ? `Remove ${info.service}’s token?` : `Remove ${info.title}?`}
        description={info.removal}
        confirmText="Remove"
        onClose={() => {
          if (!removing) setConfirming(false);
        }}
        onConfirm={() => void remove()}
      />
    </>
  );
}
