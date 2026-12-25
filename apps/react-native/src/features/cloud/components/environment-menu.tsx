import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { Notice } from '@/components/ui/design-system/notice';
import { DestructiveAction, Sheet } from '@/components/ui/design-system/overlays';
import { StateIcon } from '@/components/ui/design-system/primitives';
import { ContentGroup, ItemRow, SheetLoading } from '@/components/ui/design-system/sheet-content';
import { Bookmark, BookmarkFilled, Copy, FileJson, MessageCircle, Pencil, Plus, Share } from '@/constants/icons';
import { uniqueCopyName } from '@/features/workflow/utils/copy-name';
import { showToast } from '@/utils/toast';
import { pickEnvironment } from '../services/environment-file';
import { useEnvironmentSheet } from './use-environment-sheet';
import { EnvironmentWriteError, useEnvironmentStore } from '../stores/environment-store';
import { exportEnvironment, linkValidationMessage } from '../utils/environment-io';
import { ExportEnvironmentSheet } from './export-environment-sheet';
import { EditEnvironmentSheet } from './edit-environment-sheet';

const store = useEnvironmentStore.getState;

export function copyFailure(failure: unknown) {
  return failure instanceof EnvironmentWriteError
    ? failure.message
    : (linkValidationMessage(failure) ?? 'Couldn’t save a copy. Check the saved resources.');
}

/** Present exactly one menu or form. A route opens only after the menu has fully dismissed. */
export function EnvironmentMenu({
  id,
  onClose,
  onCreated,
  onDeleted,
}: {
  id?: string;
  onClose: () => void;
  onCreated: (id: string) => void;
  onDeleted?: () => void;
}) {
  const router = useRouter();
  const [original] = useState(() => (id ? store().getEnvironment(id) : undefined));
  const [editing, setEditing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const favorite = useEnvironmentStore((state) => !!id && state.favorites.includes(id));
  const form = useEnvironmentSheet(onClose);
  const { busy, leave } = form;
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const deleting = useRef(false);
  const [retryDelete, setRetryDelete] = useState(false);
  const erase = async () => {
    if (!id || !original || store().getEnvironment(id) !== original) {
      onClose();
      showToast.error('Environment changed', 'Check this environment before deleting it.');
      return;
    }
    try {
      await store().removeEnvironment(id);
    } catch {
      setRetryDelete(true);
      setConfirming(true);
      return;
    }
    onClose();
    onDeleted?.();
    showToast.success('Environment deleted');
  };
  type Operation = 'file' | 'copy' | 'favorite';
  const [operation, setOperation] = useState<Operation>('file');
  const [incoming, setIncoming] = useState<NonNullable<Awaited<ReturnType<typeof pickEnvironment>>>>();
  const run = (action: Operation) =>
    form.submit(async () => {
      setOperation(action);
      setError('');
      try {
        if (id) {
          if (!original || store().getEnvironment(id) !== original)
            return setError('Environment changed. Open it again.');
          if (action === 'favorite') {
            await store().setFavorite(original, !favorite);
            return () => {
              onClose();
              showToast.success(favorite ? 'Removed from favorites' : 'Added to favorites');
            };
          }
          if (action === 'copy') {
            const created = await store().duplicateEnvironment(id);
            if (!created) return setError('This environment has been deleted.');
            return () => {
              onClose();
              onCreated(created);
              showToast.success('Copy saved');
            };
          }
          exportEnvironment(original);
          return () => setExporting(true);
        }
        const content = await pickEnvironment();
        if (!content) return;
        const draft = {
          ...content,
          name: uniqueCopyName(
            content.name,
            store().environments.map((item) => item.name),
          ),
        };
        return () => {
          setIncoming(draft);
          setEditing(true);
        };
      } catch (failure) {
        setError(
          action === 'copy'
            ? copyFailure(failure)
            : id
              ? (linkValidationMessage(failure) ?? 'Couldn’t export the environment. Check sharing and try again.')
              : failure instanceof Error
                ? failure.message
                : 'Couldn’t import the environment.',
        );
      }
    });
  const ask = () =>
    leave(() => {
      onClose();
      if (id && !store().getEnvironment(id)) return showToast.error('Environment removed');
      router.push({ pathname: '/agent', params: id ? { environmentId: id } : { task: 'create-environment' } });
    });

  if (exporting && original) return <ExportEnvironmentSheet original={original} onClose={onClose} />;
  if (editing) return <EditEnvironmentSheet incoming={incoming} id={id} onClose={onClose} onCreated={onCreated} />;
  return (
    <>
      <Sheet key={form.presentation} {...form.sheet} title={id ? (original?.name ?? 'Environment') : 'Add environment'}>
        {busy ? (
          <SheetLoading
            label={
              operation === 'favorite'
                ? 'Updating favorites…'
                : operation === 'copy'
                  ? 'Saving a copy…'
                  : id
                    ? 'Preparing file…'
                    : 'Reading file…'
            }
          />
        ) : (
          <ContentGroup>
            {!original?.exampleId && (
              <ItemRow
                testID="environment-edit"
                title={id ? 'Edit environment' : 'Create environment'}
                leading={<StateIcon icon={id ? Pencil : Plus} />}
                onPress={() => leave(() => setEditing(true))}
              />
            )}
            {id && (
              <ItemRow
                testID="environment-copy"
                title="Save a copy"
                leading={<StateIcon icon={Copy} />}
                onPress={() => run('copy')}
              />
            )}
            {id && (
              <ItemRow
                testID="environment-favorite"
                title={favorite ? 'Remove from favorites' : 'Add to favorites'}
                leading={<StateIcon icon={favorite ? BookmarkFilled : Bookmark} />}
                onPress={() => run('favorite')}
              />
            )}
            <ItemRow
              testID="environment-file"
              title={id ? 'Export to file' : 'From a file'}
              leading={<StateIcon icon={id ? Share : FileJson} />}
              onPress={() => run('file')}
            />
            <ItemRow
              testID="environment-ask"
              title="Ask assistant"
              leading={<StateIcon icon={MessageCircle} />}
              onPress={ask}
            />
          </ContentGroup>
        )}
        {!!error && <Notice title={error} action={{ label: 'Retry', onPress: () => run(operation) }} />}
        {!!id && !original?.exampleId && !busy && (
          <DestructiveAction onPress={() => setConfirming(true)}>Delete environment</DestructiveAction>
        )}
      </Sheet>
      {id && (
        <ConfirmDialog
          isOpen={confirming}
          destructive
          title="Delete environment?"
          subject={original?.name}
          description="Original files and server workflows stay in place."
          confirmText={retryDelete ? 'Retry' : 'Delete'}
          error={retryDelete ? 'Couldn’t save changes. Try again.' : undefined}
          onClose={() => setConfirming(false)}
          onDismiss={() => {
            if (!deleting.current) {
              if (retryDelete) onClose();
              return;
            }
            deleting.current = false;
            // The first attempt waits for both overlays. A failed write
            // restores the original record and only reopens this confirmation.
            if (retryDelete) void erase();
            else leave(erase);
          }}
          onConfirm={() => {
            deleting.current = true;
            setConfirming(false);
          }}
        />
      )}
    </>
  );
}
