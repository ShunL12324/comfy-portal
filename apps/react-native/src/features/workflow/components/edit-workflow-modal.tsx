import { useRef, useState } from 'react';
import { CoverField } from './workflow-cover';
import { Action, Field } from '@/components/ui/design-system/primitives';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Notice } from '@/components/ui/design-system/notice';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { pickWorkflowImage } from '@/features/workflow/services/pick-workflow-image';
import {
  saveWorkflowDetails,
  WorkflowDetailsChanged,
  type WorkflowDetails,
} from '@/features/workflow/services/save-workflow-details';
import { showToast } from '@/utils/toast';

interface EditWorkflowModalProps {
  isOpen: boolean;
  onClose: () => void;
  workflowId: string;
  removeOnly?: boolean;
}

const MAX_NAME_LENGTH = 50;

function details({ id, serverId, name, thumbnail }: WorkflowDetails) {
  return { id, serverId, name, thumbnail };
}

export function EditWorkflowModal({ isOpen, onClose, workflowId, removeOnly = false }: EditWorkflowModalProps) {
  const workflow = useWorkflowStore((state) => state.workflow.find((p) => p.id === workflowId));
  const [original, setOriginal] = useState(() => workflow && details(workflow));
  const [name, setName] = useState(workflow?.name ?? '');
  const [thumbnail, setThumbnail] = useState(workflow?.thumbnail);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [removal, setRemoval] = useState<typeof workflow>(() => (removeOnly ? workflow : undefined));
  const [busy, setBusy] = useState<'picking' | 'saving'>();
  const locked = useRef(false);
  const dirty = name !== original?.name || thumbnail !== original?.thumbnail;

  // Only snapshot the editable fields. Node and usage updates must not reset a draft.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen && workflow) {
      setOriginal(details(workflow));
      setName(workflow.name);
      setThumbnail(workflow.thumbnail);
      setError('');
      setSaveError('');
      setRemoval(undefined);
    }
  }

  if (!workflow || !original) return null;
  const serverSource = (removal ?? workflow).addMethod === 'server-sync';
  const handleUpdate = async () => {
    if (locked.current) return;
    if (!name.trim()) {
      setError('Name is required');
      return;
    }
    if (
      name.trim() !== original.name &&
      useWorkflowStore
        .getState()
        .workflow.some(
          (item) =>
            item.serverId === original.serverId &&
            item.id !== original.id &&
            item.name.trim().toLowerCase() === name.trim().toLowerCase(),
        )
    ) {
      setError('This name is already in use.');
      return;
    }
    locked.current = true;
    setBusy('saving');
    setSaveError('');
    try {
      await saveWorkflowDetails(original, {
        ...(name.trim() !== original.name && { name: name.trim() }),
        ...(thumbnail !== original.thumbnail && { thumbnail: thumbnail ?? '' }),
      });
      onClose();
    } catch (error) {
      setSaveError(
        error instanceof WorkflowDetailsChanged ? error.message : 'Your changes are still here. Try saving again.',
      );
    } finally {
      locked.current = false;
      setBusy(undefined);
    }
  };

  const handleSelectImage = async () => {
    if (locked.current) return;
    locked.current = true;
    setBusy('picking');
    try {
      const uri = await pickWorkflowImage();
      if (uri) {
        setThumbnail(uri);
        setSaveError('');
      }
    } finally {
      locked.current = false;
      setBusy(undefined);
    }
  };

  const handleDelete = async () => {
    setRemoval(undefined);
    if (!removal || locked.current) return;
    const store = useWorkflowStore.getState();
    const latest = store.workflow.find((item) => item.id === removal.id);
    if (
      !latest ||
      latest.serverId !== removal.serverId ||
      latest.addMethod !== removal.addMethod ||
      latest.name !== removal.name
    ) {
      if (removeOnly) {
        onClose();
        showToast.info('This workflow changed. Reopen it before removing.');
      } else setSaveError(new WorkflowDetailsChanged().message);
      return;
    }
    locked.current = true;
    try {
      await store.removeWorkflow(removal.id);
      onClose();
      showToast.success(serverSource ? 'Workflow hidden' : 'Workflow removed');
    } catch {
      onClose();
      showToast.error('Workflow not removed', 'Try again.');
    } finally {
      locked.current = false;
    }
  };

  return (
    <>
      <Sheet
        open={isOpen && !removeOnly}
        onClose={onClose}
        title="Edit workflow"
        dirty={dirty && !busy}
        dismissible={!busy && !removal}
        footer={
          <Action
            kind="primary"
            fill
            onPress={handleUpdate}
            disabled={!!busy}
            loading={busy === 'saving'}
            reserve={['Saving…', 'Save changes']}
          >
            {busy === 'saving' ? 'Saving…' : 'Save changes'}
          </Action>
        }
      >
        <Field
          label="Name"
          value={name}
          disabled={!!busy}
          onChange={(value) => {
            setName(value.slice(0, MAX_NAME_LENGTH));
            setError('');
            setSaveError('');
          }}
          placeholder="Workflow name"
          error={error}
        />
        <CoverField
          uri={thumbnail}
          disabled={!!busy}
          onPick={handleSelectImage}
          onClear={() => {
            setThumbnail('');
            setSaveError('');
          }}
        />
        {!!saveError && <Notice title="Could not update workflow">{saveError}</Notice>}
      </Sheet>
      <ConfirmDialog
        isOpen={!!removal}
        onClose={() => {
          setRemoval(undefined);
          if (removeOnly) onClose();
        }}
        onConfirm={handleDelete}
        title={serverSource ? 'Hide workflow?' : 'Remove workflow?'}
        description={
          serverSource
            ? 'It will stay hidden after syncing. The server file and generated results are kept. You can restore it from Hidden workflows.'
            : 'Remove this workflow from this server’s list? The saved workflow content and generated results are kept.'
        }
        confirmText={serverSource ? 'Hide workflow' : 'Remove workflow'}
        destructive={!serverSource}
      />
    </>
  );
}
