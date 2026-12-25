import { useState } from 'react';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Notice } from '@/components/ui/design-system/notice';
import { ItemRow } from '@/components/ui/design-system/sheet-content';
import { Layers } from '@/constants/icons';
import type { pickEnvironment } from '../services/environment-file';
import { ImportResources } from './import-resources';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { showToast } from '@/utils/toast';
import { useEnvironmentSheet } from './use-environment-sheet';
import { EnvironmentWriteError, useEnvironmentStore } from '../stores/environment-store';

const store = useEnvironmentStore.getState;

/** A draft is local to this opening. Only the two fields the editor owns are written. */
export function EditEnvironmentSheet({
  id,
  incoming,
  onClose,
  onCreated,
}: {
  id?: string;
  incoming?: NonNullable<Awaited<ReturnType<typeof pickEnvironment>>>;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const [original] = useState(() => (id ? store().getEnvironment(id) : incoming));
  const [preview, setPreview] = useState(false);
  const [name, setName] = useState(original?.name ?? '');
  const [description, setDescription] = useState(original?.description ?? '');
  const form = useEnvironmentSheet(onClose);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const dirty = name !== (original?.name ?? '') || description !== (original?.description ?? '');

  const save = () =>
    form.submit(async () => {
      if (!name.trim()) return;
      setRetry(false);
      const edits = { name: name.trim(), description: description.trim() };
      if (
        (!id || edits.name !== original?.name) &&
        store().environments.some(
          (item) => item.id !== id && item.name.trim().toLocaleLowerCase() === edits.name.toLocaleLowerCase(),
        )
      ) {
        setError('This name is already used. Choose another.');
        return;
      }
      try {
        if (!id) {
          const created = await store().addEnvironment({
            ...(incoming ?? { models: [], extensions: [], workflows: [] }),
            ...edits,
          });
          return () => {
            onClose();
            onCreated(created);
          };
        } else {
          const current = store().getEnvironment(id);
          if (!current) return setError('This environment has been deleted.');
          if (current.name !== original?.name || current.description !== original.description) {
            setError('The saved name or description changed. Reopen this sheet to edit the latest version.');
            return;
          }
          await store().updateEnvironment(id, edits);
          return () => {
            onClose();
            showToast.success('Environment saved');
          };
        }
      } catch (failure) {
        setRetry(true);
        setError(failure instanceof EnvironmentWriteError ? failure.message : 'Couldn’t save changes. Try again.');
      }
    });

  return (
    <Sheet
      key={form.presentation}
      {...form.sheet}
      onBack={preview ? () => setPreview(false) : undefined}
      title={preview ? 'Resources' : id ? 'Edit environment' : incoming ? 'Import environment' : 'New environment'}
      dirty={dirty}
    >
      {preview && incoming ? (
        <ImportResources file={incoming} />
      ) : (
        <>
          <Field
            label="Name"
            disabled={form.busy}
            value={name}
            onChange={(text) => {
              setRetry(false);
              setName(text);
              setError('');
            }}
            placeholder="Environment name"
          />
          <Field
            label="Description"
            disabled={form.busy}
            multiline
            value={description}
            onChange={(value) => {
              setDescription(value);
              setRetry(false);
              setError('');
            }}
            placeholder="What is it for?"
            optional
          />
          {!!incoming && (
            <ItemRow
              testID="environment-preview"
              flat
              title="Preview resources"
              leading={{ icon: Layers }}
              chevron
              onPress={() => !form.busy && setPreview(true)}
            />
          )}
          {!!error && <Notice title={error} />}

          <Action
            testID="environment-save"
            kind="primary"
            fill
            loading={form.busy}
            disabled={!name.trim()}
            onPress={save}
          >
            {retry ? 'Retry' : id ? 'Save changes' : incoming ? 'Import' : 'Create'}
          </Action>
        </>
      )}
    </Sheet>
  );
}
