import { Sheet, SheetOption, SheetActions } from '@/components/ui/design-system/overlays';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';
import { useWorkflowStore } from '../stores/workflow-store';
import { serverWorkflowFilename, workflowSourceNotice } from '../utils/workflow-source';
import type { WorkflowRecord } from '../types';
import { showToast } from '@/utils/toast';
import { useRef, useState } from 'react';
import { Copy as CopyIcon, RefreshCw, X } from '@/constants/icons';
import { ContentGroup } from '@/components/ui/design-system/sheet-content';

export function WorkflowSourceSheet({ id, open, onClose }: { id: string; open: boolean; onClose: () => void }) {
  const record = useWorkflowStore((state) => state.workflow.find((item) => item.id === id));
  const [replacing, setReplacing] = useState<WorkflowRecord>();
  const writing = useRef(false);
  const [busy, setBusy] = useState(false);
  if (!record) return null;
  const missing = record.serverSync?.sourceMissing;
  const unchanged = (expected: WorkflowRecord) => {
    const latest = useWorkflowStore.getState().workflow.find((item) => item.id === id);
    if (
      latest &&
      latest.id === expected.id &&
      latest.serverId === expected.serverId &&
      latest.addMethod === 'server-sync' &&
      latest.name === expected.name &&
      latest.data === expected.data &&
      serverWorkflowFilename(latest) === serverWorkflowFilename(expected) &&
      latest.serverSync?.incoming === expected.serverSync?.incoming &&
      latest.serverSync?.sourceMissing === expected.serverSync?.sourceMissing &&
      workflowSourceNotice(latest)
    ) {
      return true;
    }
    setReplacing(undefined);
    onClose();
    showToast.info('Workflow changed', 'Review the latest version before trying again.');
    return false;
  };
  const apply = async (action: 'keep' | 'copy' | 'replace') => {
    if (writing.current) return;
    const expected = action === 'replace' ? replacing : record;
    if (!expected || !unchanged(expected)) return;
    if (
      action === 'keep'
        ? !expected.serverSync?.sourceMissing
        : !expected.serverSync?.incoming || expected.serverSync?.sourceMissing
    )
      return;
    writing.current = true;
    setBusy(true);
    try {
      const store = useWorkflowStore.getState();
      if (action === 'keep') await store.keepAsImported(id);
      else await store.applyServerUpdate(id, action === 'copy');
      setReplacing(undefined);
      onClose();
      showToast.success(action === 'keep' ? 'Saved as imported' : 'Workflow updated');
    } catch {
      setReplacing(undefined);
      showToast.error('Couldn’t save changes', 'Review the workflow and try again.');
    } finally {
      writing.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <Sheet
        open={open}
        dismissible={!busy}
        onClose={onClose}
        title={missing ? 'Keep local copy?' : 'Update workflow?'}
      >
        {!workflowSourceNotice(record) ? (
          <Copy muted size="label">
            {busy ? 'Saving…' : 'This workflow no longer has a pending update.'}
          </Copy>
        ) : missing ? (
          <>
            <Copy muted size="label">
              {record.name} is no longer on this server. Your changes will stay in an imported workflow.
            </Copy>
            <SheetActions onCancel={onClose} cancelLabel="Not now" cancelDisabled={busy}>
              <Action kind="primary" fill disabled={busy} onPress={() => apply('keep')}>
                Keep local copy
              </Action>
            </SheetActions>
          </>
        ) : (
          <>
            <Copy muted size="label">
              The server has a new version of {record.name}.
            </Copy>
            <ContentGroup>
              <SheetOption
                label="Keep copy and update"
                description="Save your current changes separately."
                icon={CopyIcon}
                disabled={busy}
                onPress={() => apply('copy')}
              />
              <SheetOption
                label="Replace local version"
                icon={RefreshCw}
                disabled={busy}
                onPress={() => setReplacing(record)}
              />
              <SheetOption label="Not now" icon={X} disabled={busy} onPress={onClose} />
            </ContentGroup>
          </>
        )}
      </Sheet>
      <ConfirmDialog
        isOpen={!!replacing}
        loading={busy}
        onClose={() => setReplacing(undefined)}
        onConfirm={() => apply('replace')}
        title="Replace local version?"
        description={`Your changes to ${replacing?.name ?? record.name} will be replaced.`}
        confirmText="Replace"
        destructive
      />
    </>
  );
}
