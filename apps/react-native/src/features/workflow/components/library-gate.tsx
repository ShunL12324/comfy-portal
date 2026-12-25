import type { PropsWithChildren } from 'react';
import { WorkspaceState } from './workspace-state';
import { Action } from '@/components/ui/design-system/primitives';
import { useServersStore } from '@/features/server/stores/server-store';
import { useLibraryRead } from '../stores/library-storage';
import { useStudioStore } from '../stores/studio-store';
import { useWorkflowStore } from '../stores/workflow-store';

const stores = {
  connections: useServersStore,
  workflows: useWorkflowStore,
  preferences: useStudioStore,
};

function retry() {
  const phases = useLibraryRead.getState();
  for (const key of Object.keys(stores) as (keyof typeof stores)[]) {
    if (phases[key] === 'failed') void stores[key].persist.rehydrate();
  }
}

/** Keep the add/edit actions out of reach until we know what is already on this device. */
export function LibraryGate({ children }: PropsWithChildren) {
  const phases = useLibraryRead();
  const failed = (Object.keys(stores) as (keyof typeof stores)[]).find((key) => phases[key] === 'failed');
  if (!failed) return Object.values(phases).includes('reading') ? <WorkspaceState /> : children;
  const titles = {
    connections: 'Couldn’t read connections',
    preferences: 'Couldn’t read your preferences',
    workflows: 'Couldn’t read workflows',
  };
  return (
    <WorkspaceState title={titles[failed]}>
      <Action testID="studio-retry-read" kind="primary" onPress={retry}>
        Retry
      </Action>
    </WorkspaceState>
  );
}
