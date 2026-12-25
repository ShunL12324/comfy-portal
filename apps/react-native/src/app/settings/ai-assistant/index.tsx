import { AssistantHelp } from '@/features/ai-assistant/components/assistant-help';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useNavigation, usePreventRemove, type NavigationAction } from 'expo-router/react-navigation';
import { endpointBase, providerKey } from '@/features/ai-assistant/provider-endpoint';
import {
  changedProvider,
  saveProviderDraft,
  stageProviderKey,
  type PendingKey,
} from '@/features/ai-assistant/services/provider-settings';
import { useRouter } from 'expo-router';
import { SettingsRow } from '@/features/ai-assistant/components/settings-row';
import { SearchableBottomSheet } from '@/components/common/selectors/bottom-sheet';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { showToast } from '@/utils/toast';
import { AppBar } from '@/components/layout/app-bar';
import { FloatingBarPage, useFloatingBar } from '@/components/layout/floating-bar-page';
import { BottomSheetProvider } from '@/context/bottom-sheet-context';
import { WorkflowPrompt } from '@/features/ai-assistant/components/workflow-prompt';
import { FormInput } from '@/components/self-ui/form-input';
import { NumberSlider, type NumberSliderHandle } from '@/components/self-ui/slider';
import { DestructiveAction, Sheet, SheetActions, useDiscardGuard } from '@/components/ui/design-system/overlays';
import { useReceipt } from '@/components/ui/design-system/use-receipt';
import { Action, ActionRow, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { PageScrollView } from '@/components/ui/design-system/page-scroll-view';
import { View } from '@/components/ui/view';
import { StyleSheet } from 'react-native';
import { PROVIDER_LABELS, PROVIDER_MODEL_HINTS, PROVIDER_ORDER, requiresEndpoint } from '@/features/ai-assistant/model';
import {
  getCatalogModels,
  loadCachedCatalog,
  refreshCatalog,
  refreshEndpointModels,
} from '@/features/ai-assistant/model-catalog';
import { useAIAssistantStore } from '@/features/ai-assistant/stores/ai-assistant-store';
import type { AIProviderType } from '@/features/ai-assistant/types';
import { ContentGroup } from '@/components/ui/design-system/sheet-content';
import { useKeySheet } from '@/features/keys/components/key-sheet';
import { testKey } from '@/features/keys/services/keys';
import { useKeyIndexStore } from '@/features/keys/stores/key-index-store';
import { aiSecretId } from '@/services/secrets/catalog';
import { CircleCheck, CircleX, Info, MessageCircle } from '@/constants/icons';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { designTokens as t } from '@/constants/design-tokens';
import { indicatorInsets } from '@/hooks/use-floating-insets';

/**
 * Sentinel for the trailing "Custom…" row. Prefixed so it can never collide
 * with a real model id.
 */
const CUSTOM_MODEL = '__custom__';

export default function AIAssistantScreen() {
  const c = useDesign();
  const router = useRouter();
  const [picker, setPicker] = useState<'model' | 'provider' | 'help'>();
  const [tempDraft, setTempDraft] = useState<number>();
  const frame = useFloatingBar();
  const gutter = usePageGutter();
  const { provider, endpointKeys } = useAIAssistantStore();
  const [disconnecting, setDisconnecting] = useState<typeof provider>();
  const [pending, setPending] = useState<PendingKey>();
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const saving = useRef(false);
  const navigation = useNavigation();
  const back = useRef<NavigationAction | null>(null);
  const [type, setType] = useState<AIProviderType>(provider?.type ?? 'openai');
  const [addressChanged, setAddressChanged] = useState(false);
  const [endpointUrl, setEndpointUrl] = useState(provider?.endpointUrl || '');
  const [modelName, setModelName] = useState(provider?.modelName || '');
  const temperatureSlider = useRef<NumberSliderHandle>(null);
  const [temperature, setTemperature] = useState(provider?.temperature ?? 0.7);
  const [isTesting, setIsTesting] = useState(false);
  const [testError, setTestError] = useState<string>();
  const { receipt: connected, show: showConnected, clear: clearConnected } = useReceipt();
  const { receipt: saved, show: showSaved, clear: clearSaved } = useReceipt();
  const request = useRef(0);
  const testing = useRef(false);
  const resetTest = useCallback(() => {
    request.current++;
    testing.current = false;
    setIsTesting(false);
    setTestError(undefined);
    clearConnected();
    clearSaved();
    setSaveError(undefined);
  }, [clearConnected, clearSaved]);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const changeModel = (next: string) => {
    if (saving.current) return;
    resetTest();
    setModelName(next);
  };

  const needsEndpoint = requiresEndpoint(type);
  const base = needsEndpoint ? endpointBase(endpointUrl) : undefined;
  const boundId = providerKey({ type, endpointUrl }, { provider, endpointKeys });
  // Never render a previous endpoint's saved key while a different address is being edited.
  const keyId = boundId ?? aiSecretId(type + '.draft');
  const stored = useKeyIndexStore((state) => (boundId ? state.entries[boundId] : undefined));
  const held = pending?.matches({ type, endpointUrl }) ? pending : undefined;
  const keySet = !!stored || !!held;
  const dirty =
    !!held || changedProvider({ type, name: PROVIDER_LABELS[type], endpointUrl, modelName, temperature }, provider);
  const leave = useDiscardGuard(dirty, () => {
    if (back.current) navigation.dispatch(back.current);
  });
  usePreventRemove(dirty || isSaving, ({ data }) => {
    if (saving.current) return;
    back.current = data.action;
    leave.request();
  });
  const keySheet = useKeySheet();
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);
  // catalogVersion is a refresh trigger: refreshCatalog swaps a module-level
  // copy, which React can't observe on its own.
  const catalogModels = useMemo(
    () => getCatalogModels(type, endpointUrl),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [type, endpointUrl, catalogVersion],
  );
  // Startup loads the stored lists; if this page opens first, show them once they're in.
  useEffect(() => {
    let active = true;
    void loadCachedCatalog().then(() => active && setCatalogVersion((v) => v + 1));
    return () => {
      active = false;
    };
  }, []);

  const handleRefreshCatalog = useCallback(async () => {
    // An OpenAI-compatible service isn't on models.dev: ask the endpoint itself.
    if (type === 'openai-compatible' && !base) {
      throw new Error('Enter the endpoint URL to refresh its model list.');
    }
    setIsRefreshingCatalog(true);
    try {
      if (type === 'openai-compatible') await (held ? held.list() : refreshEndpointModels(endpointUrl));
      else await refreshCatalog();
      setCatalogVersion((v) => v + 1);
    } finally {
      setIsRefreshingCatalog(false);
    }
  }, [type, endpointUrl, base, held]);

  // A saved model id that isn't in the catalogue means the user typed it (or
  // the catalogue has moved on), so the custom field opens on its own.
  const [customModel, setCustomModel] = useState(false);
  const labels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const model of catalogModels) counts.set(model.name, (counts.get(model.name) ?? 0) + 1);
    return counts;
  }, [catalogModels]);
  const selectedModel = catalogModels.find((model) => model.id === modelName);
  const isCustomModel = customModel || Boolean(modelName && !selectedModel);

  /** Fields required to build a working model, per provider type. */
  const isComplete = Boolean(keySet && modelName.trim() && (!needsEndpoint || base));

  // Never send an endpoint a provider doesn't take one for. The field is hidden
  // for those providers, so a value left over from an earlier selection would
  // silently redirect the provider to the wrong host with nothing on screen to
  // explain it.
  const effectiveEndpoint = base;

  const draftProvider = () => ({
    type,
    name: PROVIDER_LABELS[type],
    endpointUrl: effectiveEndpoint,
    modelName: modelName.trim(),
    temperature,
  });

  const handleSaveProvider = async () => {
    if (!isComplete || testing.current || saving.current) return;
    const draft = draftProvider();
    saving.current = true;
    setIsSaving(true);
    setSaveError(undefined);
    try {
      await saveProviderDraft(draft, held);
      setPending(undefined);
      setAddressChanged(false);
      setTemperature(draft.temperature);
      setModelName(draft.modelName);
      setEndpointUrl(draft.endpointUrl ?? '');
      showSaved(true);
    } catch {
      setSaveError('Could not save this provider. Your current settings are unchanged. Try again.');
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  const handleTestConnection = async () => {
    if (!isComplete || testing.current || saving.current) return;
    const id = ++request.current;
    testing.current = true;
    setIsTesting(true);
    setTestError(undefined);
    clearConnected();
    try {
      const result = held
        ? await held.test(modelName)
        : await testKey(keyId, { ai: { modelName, endpointUrl: effectiveEndpoint } });
      if (request.current !== id) return;
      if (held) setPending({ ...held, entry: { ...held.entry, ...result } });
      if (result.state === 'valid') showConnected(true);
      else setTestError(result.detail ?? 'Connection test failed.');
    } catch {
      if (request.current === id) setTestError('Could not test the connection. Check your key and try again.');
    } finally {
      if (request.current === id) {
        testing.current = false;
        setIsTesting(false);
      }
    }
  };

  const testLabel = isTesting ? 'Testing…' : connected ? 'Connected' : testError ? 'Retry test' : 'Test connection';
  const saveLabel = isSaving ? 'Saving…' : saved ? 'Saved' : 'Save provider';
  const canEditKey = !needsEndpoint || !!base;
  const activeEntry = held?.entry ?? stored;
  const rejected = activeEntry?.state === 'rejected';
  const keyLabel = !canEditKey ? 'Enter URL' : rejected ? 'Rejected' : held ? 'Pending' : stored ? 'Saved' : 'Add';
  const openKey = () =>
    keySheet.show(keyId, {
      context: { ai: { modelName, endpointUrl: effectiveEndpoint } },
      setup: !!held,
      stage: needsEndpoint
        ? async (value, force) => {
            const staged = await stageProviderKey(draftProvider(), value, force);
            if (staged.pending) setPending(staged.pending);
            return { ...staged.result, saved: !!staged.pending };
          }
        : undefined,
      discardStage: held
        ? () => {
            setPending(undefined);
            resetTest();
          }
        : undefined,
      onChange: resetTest,
    });
  const disconnect = async () => {
    const expected = disconnecting;
    setDisconnecting(undefined);
    if (!expected || saving.current || testing.current) return;
    saving.current = true;
    setIsSaving(true);
    try {
      if (!(await useAIAssistantStore.getState().clearProvider(expected))) {
        showToast.error('Couldn’t disconnect', 'Check the saved provider and key, then try again.');
        return;
      }
      resetTest();
      setModelName('');
      setAddressChanged(false);
      setType('openai');
      setCustomModel(false);
      setEndpointUrl('');
      setPending(undefined);
      setAddressChanged(false);
      setTemperature(0.7);
      showToast.success('Provider disconnected');
    } catch {
      showToast.error('Couldn’t disconnect', 'Try again.');
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  return (
    <FloatingBarPage frame={frame} bar={<AppBar title="AI assistant" showBack centerTitle />}>
      <BottomSheetProvider isInSheet={false}>
        <PageScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          {...indicatorInsets(frame.insets)}
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: frame.insets.top,
            paddingHorizontal: gutter,
            paddingBottom: t.layout.field,
          }}
        >
          <View pointerEvents={isSaving ? 'none' : 'auto'} style={{ gap: t.layout.inset + t.layout.badgeY }}>
            <ContentGroup>
              <SettingsRow
                compact
                title="Provider"
                testID="assistant-provider"
                value={PROVIDER_LABELS[type]}
                onPress={() => setPicker('provider')}
              />
              <SettingsRow
                compact
                title="Model"
                testID="assistant-model"
                value={selectedModel?.name || modelName.trim() || (customModel ? 'Custom…' : 'Choose')}
                onPress={() => setPicker('model')}
              />
              <SettingsRow
                compact
                title="API key"
                testID="assistant-key"
                warning={rejected}
                value={keyLabel}
                disabled={!canEditKey}
                onPress={openKey}
              />
            </ContentGroup>
            {needsEndpoint && (
              <FormInput
                title="Endpoint URL"
                accessibilityLabel="Endpoint URL"
                editable={!isSaving}
                keyboardType="url"
                containerStyle={{ marginBottom: 0 }}
                placeholder="http://localhost:11434/v1"
                value={endpointUrl}
                onChangeText={(value) => {
                  if (saving.current) return;
                  resetTest();
                  if (base !== endpointBase(value) && (held || stored)) setAddressChanged(true);
                  if (pending && !pending.matches({ type, endpointUrl: value })) setPending(undefined);
                  setEndpointUrl(value);
                }}
                autoCapitalize="none"
                autoCorrect={false}
              />
            )}

            {needsEndpoint && endpointUrl.trim() !== '' && !base && (
              <Copy size="label" style={{ color: c.danger }}>
                Use an HTTP or HTTPS address without credentials, a query or a fragment.
              </Copy>
            )}
            {held && (
              <Copy size="label" muted>
                Save the provider to keep this key. Changing the address clears it.
              </Copy>
            )}
            {needsEndpoint && base && addressChanged && !held && !stored && (
              <Copy accessibilityLiveRegion="polite" size="label" muted>
                New address. Add a key.
              </Copy>
            )}
            {isCustomModel && (
              <View style={{ gap: t.layout.related }}>
                <FormInput
                  title="Model ID"
                  accessibilityLabel="Model ID"
                  editable={!isSaving}
                  placeholder={PROVIDER_MODEL_HINTS[type]}
                  value={modelName}
                  onChangeText={changeModel}
                  autoCapitalize="none"
                  autoCorrect={false}
                  containerStyle={{ marginBottom: 0 }}
                />
              </View>
            )}

            <ContentGroup>
              <SettingsRow
                compact
                title="Temperature"
                testID="assistant-temperature"
                value={temperature.toFixed(1)}
                onPress={() => setTempDraft(temperature)}
              />
              <WorkflowPrompt />
            </ContentGroup>
            <ContentGroup>
              <SettingsRow
                compact
                title="Open assistant"
                testID="assistant-open"
                icon={MessageCircle}
                onPress={() => router.push('/agent')}
              />
              <SettingsRow
                compact
                title="How it works"
                testID="assistant-help"
                icon={Info}
                onPress={() => setPicker('help')}
              />
            </ContentGroup>
            {!!provider && (
              <View style={{ alignItems: 'flex-start' }}>
                <DestructiveAction
                  inline
                  icon={null}
                  fill={false}
                  disabled={isTesting || isSaving}
                  onPress={() => setDisconnecting(provider)}
                >
                  Disconnect provider
                </DestructiveAction>
              </View>
            )}
          </View>
        </PageScrollView>
        <View
          testID="provider-actions"
          style={{
            backgroundColor: c.paper,
            paddingHorizontal: gutter,
            paddingTop: t.navigation.contentGap,
            paddingBottom: Math.max(t.layout.field, frame.insets.bottom),
            borderTopWidth: StyleSheet.hairlineWidth,
            borderColor: c.subtle,
            gap: t.layout.related,
          }}
        >
          {(saveError || testError) && (
            <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
              {saveError ?? testError}
            </Copy>
          )}
          <ActionRow>
            <Action
              fill
              testID="assistant-test"
              kind="secondary"
              loading={isTesting}
              disabled={!isComplete || isSaving}
              label={testLabel}
              reserve={['Test connection', 'Testing…', 'Connected', 'Retry test']}
              icon={connected ? CircleCheck : testError ? CircleX : undefined}
              onPress={handleTestConnection}
            >
              {testLabel}
            </Action>
            <Action
              fill
              testID="assistant-save"
              kind="primary"
              label={saveLabel}
              reserve={['Save provider', 'Saving…', 'Saved']}
              loading={isSaving}
              disabled={!isComplete || isTesting}
              onPress={handleSaveProvider}
            >
              {saveLabel}
            </Action>
          </ActionRow>
        </View>
      </BottomSheetProvider>
      <SearchableBottomSheet
        isVisible={picker === 'provider'}
        onClose={() => setPicker(undefined)}
        value={type}
        title="Provider"
        searchNoun="providers"
        options={PROVIDER_ORDER.map((key) => ({
          value: key,
          label: PROVIDER_LABELS[key],
        }))}
        onSelect={(value) => {
          setPicker(undefined);
          const next = PROVIDER_ORDER.find((key) => key === value);
          if (!next || next === type) return;
          setType(next);
          setPending(undefined);
          const saved = provider?.type === next ? provider : undefined;
          setEndpointUrl(saved?.endpointUrl ?? '');
          setAddressChanged(false);
          changeModel(saved?.modelName ?? '');
          setCustomModel(false);
        }}
      />
      <SearchableBottomSheet
        isVisible={picker === 'model'}
        onClose={() => setPicker(undefined)}
        value={isCustomModel ? CUSTOM_MODEL : modelName}
        title="Model"
        searchNoun="models"
        showSearch={catalogModels.length > 0}
        showRefreshButton
        onRefresh={handleRefreshCatalog}
        isRefreshing={isRefreshingCatalog}
        options={[
          ...catalogModels.map((model) => ({
            value: model.id,
            label: model.name || model.id,
            description: (labels.get(model.name) ?? 0) > 1 ? model.id : undefined,
          })),
          {
            value: CUSTOM_MODEL,
            label: 'Custom…',
            description: 'Enter a model ID manually',
          },
        ]}

        onSelect={(next) => {
          setPicker(undefined);
          setCustomModel(next === CUSTOM_MODEL);
          changeModel(next === CUSTOM_MODEL ? (isCustomModel ? modelName : '') : next);
        }}
      />
      <Sheet title="Temperature" open={tempDraft !== undefined} onClose={() => setTempDraft(undefined)}>
        <NumberSlider
          ref={temperatureSlider}
          value={tempDraft ?? temperature}
          minValue={0}
          maxValue={2}
          step={0.1}
          onChange={(value) => setTempDraft((current) => (current === undefined ? undefined : value))}
          showButtons={false}
          label="Temperature"
          lowerHint="Precise"
          upperHint="Varied"
          minimumReadoutWidth={t.slider.calibratedWidth}
        />
        <SheetActions onCancel={() => setTempDraft(undefined)}>
          <Action
            kind="primary"
            fill
            onPress={() => {
              setTemperature(temperatureSlider.current?.readValue() ?? tempDraft ?? temperature);
              resetTest();
              setTempDraft(undefined);
            }}
          >
            Done
          </Action>
        </SheetActions>
      </Sheet>
      <AssistantHelp open={picker === 'help'} onClose={() => setPicker(undefined)} />
      <ConfirmDialog
        isOpen={!!disconnecting}
        title="Disconnect provider?"
        destructive
        description={
          dirty
            ? 'Your unsaved changes will be discarded. Conversations and saved keys stay on this device.'
            : 'Conversations and saved keys stay on this device.'
        }
        confirmText="Disconnect"
        onClose={() => setDisconnecting(undefined)}
        onConfirm={disconnect}
      />
      {leave.confirm}
      {keySheet.element}
    </FloatingBarPage>
  );
}
