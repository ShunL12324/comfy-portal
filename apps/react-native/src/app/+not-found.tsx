import { useRouter } from 'expo-router';
import { WorkspaceState } from '@/features/workflow/components/workspace-state';
import { Unlink } from '@/constants/icons';
import { Action } from '@/components/ui/design-system/primitives';

export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <WorkspaceState title="Page unavailable" icon={Unlink} message="This link is no longer available.">
      <Action testID="open-workspace" kind="primary" onPress={() => router.dismissTo('/')}>
        Open workspace
      </Action>
    </WorkspaceState>
  );
}
