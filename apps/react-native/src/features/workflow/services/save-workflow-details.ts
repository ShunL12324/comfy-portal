import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import type { WorkflowRecord } from '@/features/workflow/types';
import { saveWorkflowThumbnail } from '@/services/image-storage';

type Details = Pick<WorkflowRecord, 'name' | 'thumbnail'>;
export type WorkflowDetails = Pick<WorkflowRecord, 'id' | 'serverId'> & Details;

export class WorkflowDetailsChanged extends Error {
  constructor() {
    super('This workflow changed. Reopen it to review the latest version.');
  }
}

/** Update only fields the user edited. Never write back a graph captured before the picker opened. */
export async function saveWorkflowDetails(
  original: WorkflowDetails,
  edits: Partial<Details>,
  sourceIsCurrent?: () => boolean,
) {
  const { id: workflowId, serverId } = original;
  const assertCurrent = () => {
    const record = useWorkflowStore.getState().workflow.find((item) => item.id === workflowId);
    if (
      !record ||
      (sourceIsCurrent && !sourceIsCurrent()) ||
      record.serverId !== serverId ||
      (edits.name !== undefined &&
        (record.name !== original.name ||
          (record.name !== edits.name &&
            useWorkflowStore
              .getState()
              .workflow.some(
                (other) =>
                  other.id !== workflowId &&
                  other.serverId === serverId &&
                  other.name.trim().toLowerCase() === edits.name?.trim().toLowerCase(),
              )))) ||
      (edits.thumbnail !== undefined && record.thumbnail !== original.thumbnail)
    ) {
      throw new WorkflowDetailsChanged();
    }
  };

  assertCurrent();
  const changes = { ...edits };
  const discard = (imageUri: string) =>
    saveWorkflowThumbnail({ serverId, workflowId, imageUri, delete: true }).catch(() => undefined);
  if (edits.thumbnail) {
    const saved = await saveWorkflowThumbnail({ serverId, workflowId, imageUri: edits.thumbnail });
    if (!saved) throw new Error('Could not save the thumbnail.');
    changes.thumbnail = saved.path;
  }
  try {
    assertCurrent();
    if (Object.keys(changes).length) await useWorkflowStore.getState().saveDetails(workflowId, changes);
  } catch (error) {
    if (changes.thumbnail) await discard(changes.thumbnail);
    throw error;
  }
  // Copies can share a cover. Image storage checks every remaining reference before removing it.
  if (original.thumbnail && changes.thumbnail !== undefined && original.thumbnail !== changes.thumbnail)
    await discard(original.thumbnail);
}
