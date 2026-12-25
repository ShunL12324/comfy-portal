import * as Clipboard from 'expo-clipboard';
import { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { OptionSelector } from '@/components/common/selectors/option-selector';
import { Notice } from '@/components/ui/design-system/notice';
import { Sheet, SheetActions } from '@/components/ui/design-system/overlays';
import { Action, Copy, Field, useDesign } from '@/components/ui/design-system/primitives';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { designTokens as t } from '@/constants/design-tokens';
import { Box, ChevronDown, Clipboard as Paste } from '@/constants/icons';
import { useKeySheet } from '@/features/keys/components/key-sheet';
import { useKeyEntry } from '@/features/keys/stores/key-index-store';
import { MODEL_TYPES, ModelUrlError } from '@/services/model-url';
import { formatBytes } from '@/utils/format';
import { hasLinkCredentials, LINK_CREDENTIAL_ERROR } from '@/utils/portable-link';
import { showToast } from '@/utils/toast';
import { repositoryAddress, reviewModelLink, type ModelReview, type ModelSource } from '../services/model-access';
import { useEnvironmentSheet } from './use-environment-sheet';
import { EnvironmentWriteError, useEnvironmentStore } from '../stores/environment-store';
import type { EnvironmentModel } from '../types';
import { environmentModelFile } from '../utils/workflow-models';
import { chosenModelType } from '../utils/added-model';
import { addExtension, ModelConflictError, putModel } from '../utils/environment-edits';
import { extensionLink, linkValidationMessage } from '../utils/environment-io';
import { modelKindLabel } from '../utils/environment-resources';

const store = useEnvironmentStore.getState;
const sources: { value: ModelSource; label: string }[] = [
  { value: 'huggingface', label: 'Hugging Face' },
  { value: 'civitai', label: 'Civitai' },
  { value: 'direct', label: 'Direct URL' },
];
const fieldLabels = { huggingface: 'Repository or file URL', civitai: 'Model version URL', direct: 'Model URL' };
type Review = ModelReview & { previous: EnvironmentModel[] };
type Issue = { message: string; key?: 'hf' | 'civitai'; retry?: boolean };

function plannedModel(review: Review | undefined, selection: number | undefined, filename: string, type: string) {
  const file = selection !== undefined ? review?.files[selection] : undefined;
  if (!review || !file) return;
  try {
    return putModel(review.previous, {
      url: file.url,
      pageUrl: review.pageUrl,
      label: file.label,
      sizeBytes: file.sizeBytes,
      filename: filename.trim() || file.filename,
      type,
    });
  } catch (failure) {
    if (failure instanceof ModelConflictError) return { error: failure.message };
    throw failure;
  }
}

function ModelFile({ name, details, open }: { name: string; details?: string; open?: () => void }) {
  const c = useDesign();
  const content = (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        padding: t.layout.field,
        minHeight: t.height.field,
        backgroundColor: c.well,
        borderRadius: t.radius.control,
        gap: t.layout.related,
      }}
    >
      <Box size={t.icon.control} color={c.secondary} />
      <View style={{ flex: 1, minWidth: 0, gap: t.layout.label }}>
        <Copy style={{ fontFamily: t.font.medium }} numberOfLines={2} ellipsizeMode="middle">
          {name}
        </Copy>
        {!!details && (
          <Copy muted size="label" numberOfLines={2} ellipsizeMode="middle">
            {details}
          </Copy>
        )}
      </View>
      {!!open && <ChevronDown size={t.icon.control} color={c.muted} />}
    </View>
  );
  if (!open) return content;
  return (
    <PressSurface
      accessibilityRole="button"
      accessibilityLabel={['Model file', name, details].filter(Boolean).join('. ')}
      onPress={open}
    >
      {content}
    </PressSurface>
  );
}

/** Only an explicit review reads a model source. Changing the address, source or
 * closing this form invalidates any earlier lookup or clipboard response. */
export function AddResourceSheet({
  environmentId,
  model,
  expected = '',
  onClose,
  onSaved,
}: {
  environmentId: string;
  model: boolean;
  expected?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const form = useEnvironmentSheet(onClose);
  const [source, setSource] = useState<ModelSource>('huggingface');
  const [url, setUrl] = useState('');
  const [filename, setFilename] = useState(expected);
  const [destination, setDestination] = useState<string>();
  const [review, setReview] = useState<Review>();
  const [selection, setSelection] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Issue>();
  const key = useKeyEntry(source === 'civitai' ? 'civitai' : 'hf');
  const keys = useKeySheet();
  const revision = useRef(0);
  const pending = useRef(false);
  const dirty = !!url.trim() || !!destination || filename !== expected;
  useEffect(
    () => () => {
      revision.current++;
    },
    [],
  );
  const close = () => {
    revision.current++;
    form.close();
  };
  const file = selection === undefined ? undefined : review?.files[selection];
  const folder = chosenModelType({
    chosen: destination ?? 'checkpoints',
    picked: !!destination,
    suggested: file?.suggestedType,
  });
  const plan = useMemo(() => plannedModel(review, selection, filename, folder), [review, selection, filename, folder]);
  const choices = useMemo(
    () =>
      review?.files.map(({ filename, description, sizeBytes }, index) => ({
        value: String(index),
        label: filename,
        description: [description, sizeBytes == null ? 'Size unknown' : formatBytes(sizeBytes)]
          .filter(Boolean)
          .join(' · '),
      })) ?? [],
    [review],
  );
  const invalidName = !!expected && (!filename.trim() || /[\\/]/.test(filename) || filename.trim() === '..');
  const title = model ? 'Add model' : 'Add extension';

  const edit = (value: string) => {
    revision.current++;
    pending.current = false;
    setBusy(false);
    setReview(undefined);
    setSelection(undefined);
    setError(undefined);
    setUrl(value);
  };
  const paste = async () => {
    if (pending.current || form.busy) return;
    const current = ++revision.current;
    try {
      const text = (await Clipboard.getStringAsync()).trim();
      if (revision.current !== current) return;
      if (!text || hasLinkCredentials(text)) {
        setError({ message: text ? LINK_CREDENTIAL_ERROR : 'Copy a link first.' });
        return;
      }
      edit(text);
    } catch {
      if (revision.current === current)
        setError({ message: 'Couldn’t read the clipboard. Paste the address into the field.' });
    }
  };

  const lookup = async () => {
    const environment = store().getEnvironment(environmentId);
    if (!environment || environment.exampleId || !url.trim() || pending.current || form.busy) return;
    const current = ++revision.current;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await reviewModelLink(source, url);
      if (revision.current !== current) return;
      setReview({ ...result, previous: environment.models });
      setSelection(result.selected);
    } catch (failure) {
      if (revision.current !== current) return;
      const restricted = failure instanceof ModelUrlError && (failure.status === 401 || failure.status === 403);
      setError({
        message:
          failure instanceof ModelUrlError ? failure.message : 'Couldn’t read the source. Check your connection.',
        key: restricted && source !== 'direct' ? (source === 'civitai' ? 'civitai' : 'hf') : undefined,
        retry: !restricted && (!(failure instanceof ModelUrlError) || !!failure.status),
      });
    } finally {
      if (revision.current === current) {
        pending.current = false;
        setBusy(false);
      }
    }
  };

  const save = () => {
    if (!url.trim() || form.busy || pending.current || invalidName) return;
    if (model && !review) return lookup();
    return form.submit(async () => {
      revision.current++;
      let message: string;
      const current = store().getEnvironment(environmentId);
      if (!current || current.exampleId) return setError({ message: 'This environment is no longer editable.' });
      try {
        if (model) {
          if (!plan || 'error' in plan) return;
          if (review?.previous !== current.models) {
            setReview(undefined);
            setSelection(undefined);
            return setError({ message: 'The models changed. Review this link again.' });
          }
          await store().updateEnvironment(environmentId, { models: plan.models });
          message = plan.replaced ? 'Model updated' : 'Model added';
        } else {
          const checked = extensionLink.safeParse(repositoryAddress(url, 'github.com'));
          if (!checked.success) {
            return setError({
              message: linkValidationMessage(checked.error) ?? 'Enter the owner and repository on GitHub.',
            });
          }
          const parsed = new URL(checked.data);
          const result = addExtension(current.extensions, parsed.origin + parsed.pathname);
          if (result.added) await store().updateEnvironment(environmentId, { extensions: result.extensions });
          message = result.added ? 'Extension added' : 'Extension already listed';
        }
        return () => {
          onSaved();
          showToast.success(message);
          onClose();
        };
      } catch (failure) {
        setError({
          retry: failure instanceof EnvironmentWriteError,
          message:
            failure instanceof EnvironmentWriteError
              ? failure.message
              : (linkValidationMessage(failure) ?? 'Couldn’t save this resource. Check the address and filename.'),
        });
      }
    });
  };
  const changeKey = (id: 'hf' | 'civitai') => {
    const current = revision.current;
    keys.show(id, {
      setup: true,
      stackBehavior: 'push',
      onChange: ({ saved }) => {
        if (saved && current === revision.current) void lookup();
      },
    });
  };
  const selectedFolder = MODEL_TYPES.some((value) => value === folder) ? MODEL_TYPES : [folder, ...MODEL_TYPES];
  const selected = selection === undefined ? undefined : choices[selection];
  const target = destination || file ? folder : '';
  const choice = error?.key;
  const previous = plan && 'previous' in plan ? plan.previous : undefined;
  let label = previous ? 'Update model' : title;
  if (form.busy) label = 'Saving…';
  else if (busy) label = 'Checking…';
  else if (choice) label = (key ? 'Check ' : 'Add ') + (choice === 'hf' ? 'token' : 'key');
  else if (error?.retry) label = 'Retry';
  else if (model && !review) label = 'Review model';
  const locked = form.busy ? 'none' : undefined;
  return (
    <>
      <Sheet title={title} key={form.presentation} {...form.sheet} onClose={close} dirty={dirty}>
        {model && (
          <View pointerEvents={locked}>
            <OptionSelector
              inline
              value={source}
              title="Source"
              panelTitle="Model sources"
              options={sources}
              showSearch
              searchNoun="model sources"
              onChange={(value) => {
                if (value !== source) {
                  setSource(value);
                  edit('');
                }
              }}
            />
          </View>
        )}
        <Field
          disabled={form.busy}
          label={model ? fieldLabels[source] : 'GitHub repository'}
          value={url}
          onChange={edit}
          placeholder={!model || source === 'huggingface' ? 'Owner / Repository' : 'https://…'}
          trailing={
            <Action
              kind="text"
              testID="resource-paste"
              icon={Paste}
              label="Paste address"
              disabled={busy || form.busy}
              onPress={paste}
            />
          }
        />
        {!!expected && (
          <Field
            disabled={form.busy}
            label="Workflow filename"
            value={filename}
            onChange={(value) => {
              setFilename(value);
              setError(undefined);
            }}
            error={invalidName ? 'Enter a filename without a directory.' : undefined}
          />
        )}
        {model && (
          <View pointerEvents={locked}>
            <OptionSelector
              inline
              value={target}
              title="Destination"
              panelTitle="Model folders"
              showSearch
              searchNoun="model folders"
              onChange={(value) => {
                setDestination(value || undefined);
                setError(undefined);
              }}
              options={[
                ...selectedFolder.map((value) => ({
                  value,
                  label: modelKindLabel(value),
                  description: 'models/' + value,
                })),
                { value: '', label: 'Automatic' },
              ]}
            />
          </View>
        )}
        {model && choices.length > 1 ? (
          <View pointerEvents={locked}>
            <OptionSelector
              title="File"
              panelTitle="Model files"
              initiallyOpen={!selected}
              value={selected?.value ?? ''}
              options={choices}
              showSearch
              searchNoun="model files"
              trigger={(open) => (
                <ModelFile open={open} name={selected?.label ?? 'Choose file'} details={selected?.description} />
              )}
              onChange={(value) => {
                setSelection(Number(value));
                setError(undefined);
              }}
            />
          </View>
        ) : (
          selected && <ModelFile name={selected.label} details={selected.description} />
        )}
        {plan && 'error' in plan ? (
          <Notice inline title={plan.error} />
        ) : previous ? (
          <Copy muted size="label" testID="resource-update-target">
            {`Updates ${hasLinkCredentials(previous.url) ? 'a model' : environmentModelFile(previous)} in ${modelKindLabel(previous.type)}.`}
          </Copy>
        ) : null}
        {error && <Notice inline title={error.message} />}
        <SheetActions>
          <Action
            kind="primary"
            fill
            disabled={!url.trim() || invalidName || (!!review && (!plan || 'error' in plan))}
            loading={busy || form.busy}
            reserve={model ? ['Review model', 'Update model', 'Checking…'] : undefined}
            onPress={choice ? () => changeKey(choice) : save}
          >
            {label}
          </Action>
        </SheetActions>
      </Sheet>
      {keys.element}
    </>
  );
}
