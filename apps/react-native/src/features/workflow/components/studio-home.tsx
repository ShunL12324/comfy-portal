import { useRef, useState } from 'react';
import { AddServerModal, type AddServerModalRef } from '@/features/server/components/add-server-modal';
import { ConnectionsSheet } from '@/features/server/components/connections-sheet';
import { useServersStore } from '@/features/server/stores/server-store';
import { studioConnection, useStudioStore } from '../stores/studio-store';
import { LibraryGate } from './library-gate';
import { WorkflowLibrary } from './workflow-library';
import { StudioWelcome } from './studio-welcome';

export function StudioHome() {
  return (
    <LibraryGate>
      <CurrentLibrary />
    </LibraryGate>
  );
}

function CurrentLibrary() {
  const selected = useStudioStore((state) => state.selectedId);
  const serverId = useServersStore((state) => studioConnection(state.servers, selected)?.id);
  const [switching, setSwitching] = useState(false);
  const [creating, setCreating] = useState(false);
  const add = useRef<AddServerModalRef>(null);
  // Both overlays outlive the selected library. Removing a connection or adding
  // the first one must not interrupt dismissal or discard a failed form.
  return (
    <>
      {serverId && !creating ? (
        <WorkflowLibrary key={serverId} serverId={serverId} home onSwitch={() => setSwitching(true)} />
      ) : (
        <StudioWelcome
          onAdd={() => {
            setCreating(true);
            add.current?.present();
          }}
        />
      )}
      <ConnectionsSheet open={switching} onClose={() => setSwitching(false)} />
      <AddServerModal
        ref={add}
        onAdded={(id) => useStudioStore.getState().select(id)}
        onDismiss={() => setCreating(false)}
      />
    </>
  );
}
