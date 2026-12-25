import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ConnectionsSheet } from '@/features/server/components/connections-sheet';
import { LibraryGate } from '@/features/workflow/components/library-gate';
import { WorkflowLibrary } from '@/features/workflow/components/workflow-library';

/** A shared image or direct link opens its own library. Only an explicit switch changes Studio. */
export default function ServerScreen() {
  const { serverId } = useLocalSearchParams<{ serverId: string }>();
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  return (
    <LibraryGate>
      <WorkflowLibrary key={serverId} serverId={serverId} onSwitch={() => setSwitching(true)} />
      <ConnectionsSheet
        currentId={serverId}
        open={switching}
        onClose={() => setSwitching(false)}
        onSelected={() => router.navigate('/')}
      />
    </LibraryGate>
  );
}
