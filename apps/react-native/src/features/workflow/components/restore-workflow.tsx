import { useRef, useState } from 'react';
import { useServersStore } from '@/features/server/stores/server-store';
import type { Server } from '@/features/server/types';
import { displayAddress } from '@/features/server/utils/connection-form';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { showToast } from '@/utils/toast';
import { useSavedSettings } from '../hooks/use-saved-settings';
import { saveWorkflowDetails } from '../services/save-workflow-details';
import { savedAsset } from '../services/reuse-source';
import { useLibraryRead } from '../stores/library-storage';
import { studioConnection, useStudioStore } from '../stores/studio-store';
import { useWorkflowStore } from '../stores/workflow-store';
import type { Workflow, WorkflowRecord } from '../types';
import { uniqueCopyName } from '../utils/copy-name';
import { AddWorkflowSheet } from './import-workflow-modal';

interface RestoreProps {
  assetId: string;
  onClose: () => void;
  onRestored: (serverId: string, workflowId: string) => void;
}

export function RestoreWorkflow(props: RestoreProps) {
  return <RestoreFromImage key={props.assetId} {...props} />;
}

function RestoreFromImage({ assetId, onClose, onRestored }: RestoreProps) {
  const { source, graph, loading } = useSavedSettings(assetId);
  const selected = useStudioStore((state) => state.selectedId);
  const target = useServersStore((s) => studioConnection(s.servers, selected));
  const name = source?.metadata.producedBy?.workflowName?.trim() || 'Restored workflow';
  return (
    <CopyReview
      name={name}
      graph={graph}
      loading={loading}
      cover={source?.kind === 'image' ? source.path : undefined}
      target={target}
      validSource={() => !!source && source === savedAsset(assetId)}
      onClose={onClose}
      onRestored={onRestored}
    />
  );
}

/** A local duplicate has no relationship to the original server file. */
export function DuplicateWorkflow({ record, onClose }: { record: WorkflowRecord; onClose: () => void }) {
  const target = useServersStore((s) => s.servers.find((server) => server.id === record.serverId));
  const current = useWorkflowStore((s) => s.workflow.find((item) => item.id === record.id));
  const same = (candidate?: WorkflowRecord) =>
    candidate?.serverId === record.serverId && candidate.data === record.data && candidate.name === record.name;
  return (
    <CopyReview
      name={record.name}
      cover={record.thumbnail}
      graph={same(current) ? record.data : undefined}
      target={target}
      validSource={() => same(useWorkflowStore.getState().workflow.find((item) => item.id === record.id))}
      onClose={onClose}
    />
  );
}

const names = (id: string) =>
  useWorkflowStore
    .getState()
    .workflow.filter((w) => w.serverId === id)
    .map((w) => w.name);
const ready = () => Object.values(useLibraryRead.getState()).every((phase) => phase === 'ready');

function CopyReview({
  name,
  cover,
  graph,
  loading,
  target,
  validSource,
  onClose,
  onRestored,
}: {
  name: string;
  cover?: string;
  graph?: Workflow;
  loading?: boolean;
  target?: Server;
  validSource: () => boolean;
  onClose: () => void;
  onRestored?: RestoreProps['onRestored'];
}) {
  // Snapshot the destination the user was shown. A selection or address change
  // while reading a graph must never redirect the pending confirmation.
  const [initial] = useState(target);
  const [chosen, setChosen] = useState<Server>();
  const servers = useServersStore((state) => state.servers);
  const original = chosen ?? initial;
  // Re-check both the initiating session and the explicitly chosen destination.
  // A new Studio selection never silently redirects an outstanding confirmation.
  const current = () => {
    if (!original || !initial || !ready()) return false;
    const list = useServersStore.getState().servers;
    const studio = onRestored
      ? studioConnection(list, useStudioStore.getState().selectedId)
      : list.find((s) => s.id === initial.id);
    const selected = list.find((row) => row.id === original.id);
    return (
      sameConnection(initial, studio) &&
      initial.name === studio?.name &&
      sameConnection(original, selected) &&
      selected?.name === original.name
    );
  };
  const canWrite = current();
  const [suggestion] = useState(() => (initial ? uniqueCopyName(name, names(initial.id)) : name));
  const written = useRef<string | undefined>(undefined);
  const active = useRef(original);
  const error = !original
    ? 'Add a connection before restoring a workflow.'
    : !canWrite
      ? 'The connection changed. Reopen to review the destination.'
      : !loading && !graph
        ? 'The original is no longer available. Return and choose another source.'
        : undefined;
  return (
    <AddWorkflowSheet
      isOpen
      destination={original?.name}
      review={{
        name: suggestion,
        source: name,
        cover,
        choose:
          onRestored && servers.length > 1 && canWrite && !loading
            ? {
                servers,
                selected: original?.id,
                pick: (server: Server) => {
                  active.current = server;
                  setChosen(server);
                  return uniqueCopyName(name, names(server.id));
                },
              }
            : undefined,
        method: onRestored ? 'restored' : 'duplicate',
        address: original ? displayAddress(original) : '',
        loading: !error && loading,
        graph: error ? undefined : graph,
        error,
        taken: (value) => !!original && names(original.id).some((n) => n.trim().toLowerCase() === value.toLowerCase()),
      }}
      onAdd={async (draft) => {
        if (
          !original ||
          active.current !== original ||
          !current() ||
          !validSource() ||
          !graph ||
          graph !== draft.data ||
          written.current
        )
          throw new Error('The source or destination changed.');
        const [id] = await useWorkflowStore.getState().saveImports(
          [
            {
              name: draft.name,
              serverId: original.id,
              data: graph,
              addMethod: draft.method,
            },
          ],
          () => original === active.current && current() && validSource(),
        );
        written.current = id;
        if (!draft.thumbnail) return;
        try {
          await saveWorkflowDetails(
            { id, serverId: original.id, name: draft.name },
            { thumbnail: draft.thumbnail },
            () => current() && validSource(),
          );
        } catch {
          return { previewFailed: true };
        }
      }}
      onClose={() => {
        const id = written.current;
        if (id && original && onRestored) {
          const found = useWorkflowStore.getState().bindings.some((b) => b.id === id && b.serverId === original.id);
          if (current() && found) {
            onRestored(original.id, id);
            return;
          }
          showToast.info('The connection or workflow changed. Return to Workflows to check it.');
        }
        onClose();
      }}
    />
  );
}
