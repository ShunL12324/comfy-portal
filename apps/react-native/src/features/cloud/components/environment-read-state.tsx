import { EmptyState } from '@/components/self-ui/empty-state';
import { Action } from '@/components/ui/design-system/primitives';
import { SheetLoading } from '@/components/ui/design-system/sheet-content';
import { Layers } from '@/constants/icons';
import { retryEnvironmentRead, useEnvironmentRead } from '../stores/environment-store';

export function EnvironmentReadState() {
  const state = useEnvironmentRead();
  if (state === 'failed')
    return (
      <EmptyState
        align="center"
        icon={Layers}
        testID="environment-read-error"
        title="Couldn’t read environments"
        action={
          <Action kind="text" testID="environment-read-retry" onPress={retryEnvironmentRead}>
            Retry
          </Action>
        }
      >
        Your saved items are unchanged.
      </EmptyState>
    );
  return <SheetLoading label="Reading environments…" />;
}
