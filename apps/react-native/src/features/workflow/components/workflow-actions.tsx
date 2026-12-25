import { useRef, useState } from 'react';
import { Sheet, SheetOption } from '@/components/ui/design-system/overlays';
import { ContentGroup } from '@/components/ui/design-system/sheet-content';
import { Copy, EyeOff, MessageCircle, Pencil, Pin, PinOff, RotateCw, Trash2 } from '@/constants/icons';
import { showToast } from '@/utils/toast';
import type { LibraryEntry } from '../utils/studio-library';
import { useWorkflowStore } from '../stores/workflow-store';
import { useStudioStore } from '../stores/studio-store';
import { workflowSourceNotice } from '../utils/workflow-source';
import { WorkflowSourceSheet } from './workflow-source-sheet';
import { EditWorkflowModal } from './edit-workflow-modal';
import { DuplicateWorkflow } from './restore-workflow';

type Choice = 'source' | 'edit' | 'duplicate' | 'remove' | 'pin' | 'ask';

/** This menu belongs to the library, not a recycled row. Finish dismissing before pushing a second sheet. */
export function WorkflowActions({
  entry,
  onClose,
  onAsk,
}: {
  entry: LibraryEntry;
  onClose: () => void;
  onAsk: (entry: LibraryEntry) => void;
}) {
  const { record, pinned } = entry;
  const source = record.addMethod === 'server-sync';
  const notice = workflowSourceNotice(record);
  const [open, setOpen] = useState(true);
  const [panel, setPanel] = useState<Choice>();
  const choice = useRef<Choice | undefined>(undefined);
  const done = useRef(false);
  function choose(action: Choice) {
    if (choice.current || done.current) return;
    choice.current = action;
    setOpen(false);
  }
  const dismiss = () => {
    if (done.current) return;
    done.current = true;
    const action = choice.current;
    if (!action) return onClose();
    const item = useWorkflowStore.getState().workflow.find((item) => item.id === record.id);
    if (
      !item ||
      item.serverId !== record.serverId ||
      item.data !== record.data ||
      item.name !== record.name ||
      item.addMethod !== record.addMethod
    ) {
      showToast.info('This workflow changed. Reopen it to continue.');
      return onClose();
    }
    if (action === 'pin') {
      const studio = useStudioStore.getState();
      if (studio.pinned.includes(record.id) === pinned) {
        studio.togglePin(record.id);
        showToast.success(pinned ? 'Unpinned' : 'Pinned to Workflows');
      }
      onClose();
    } else if (action === 'ask') {
      onClose();
      onAsk(entry);
    } else setPanel(action);
  };
  if (panel === 'duplicate') return <DuplicateWorkflow record={record} onClose={onClose} />;
  if (panel === 'source') return <WorkflowSourceSheet id={record.id} open onClose={onClose} />;
  if (panel === 'edit' || panel === 'remove')
    return <EditWorkflowModal workflowId={record.id} isOpen onClose={onClose} removeOnly={panel === 'remove'} />;
  return (
    <Sheet title={record.name} open={open} onClose={() => setOpen(false)} onDismiss={dismiss}>
      <ContentGroup>
        {notice && (
          <SheetOption
            label={notice === 'Source removed' ? 'Keep local copy' : notice}
            icon={RotateCw}
            onPress={() => choose('source')}
          />
        )}
        <SheetOption label="Edit workflow" icon={Pencil} onPress={() => choose('edit')} />
        <SheetOption
          label={pinned ? 'Unpin workflow' : 'Pin workflow'}
          icon={pinned ? PinOff : Pin}
          onPress={() => choose('pin')}
        />
        <SheetOption label="Duplicate" icon={Copy} onPress={() => choose('duplicate')} />
        <SheetOption label="Ask assistant" icon={MessageCircle} onPress={() => choose('ask')} />
        <SheetOption
          label={source ? 'Hide on this device' : 'Remove workflow'}
          icon={source ? EyeOff : Trash2}
          destructive={!source}
          onPress={() => choose('remove')}
        />
      </ContentGroup>
    </Sheet>
  );
}
