import { useState } from 'react';
import { Sheet } from '@/components/ui/design-system/overlays';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { ItemRow } from '@/components/ui/design-system/sheet-content';
import { Notice } from '@/components/ui/design-system/notice';
import { FileJson } from '@/constants/icons';
import { useEnvironmentSheet } from './use-environment-sheet';
import { shareEnvironment, environmentFilename } from '../services/environment-file';
import { exportEnvironment, linkValidationMessage } from '../utils/environment-io';
import { useEnvironmentStore } from '../stores/environment-store';
import type { Environment } from '../types';

export function ExportEnvironmentSheet({ original, onClose }: { original: Environment; onClose: () => void }) {
  const form = useEnvironmentSheet(onClose);
  const [blocked] = useState(() => {
    try {
      exportEnvironment(original);
      return '';
    } catch (error) {
      return linkValidationMessage(error) ?? 'Check this environment before sharing.';
    }
  });
  const [error, setError] = useState('');
  const share = () =>
    form.submit(async () => {
      if (blocked) return;
      if (useEnvironmentStore.getState().getEnvironment(original.id) !== original)
        return setError('Environment changed. Open it again.');
      try {
        await shareEnvironment(original);
        return onClose;
      } catch (failure) {
        setError(linkValidationMessage(failure) ?? 'Couldn’t share this file. Try again.');
      }
    });
  return (
    <Sheet key={form.presentation} {...form.sheet} title="Export environment">
      <ItemRow flat titleLines={0} title={environmentFilename(original.name)} leading={{ icon: FileJson }} />
      {blocked ? (
        <Notice title={blocked} />
      ) : (
        <>
          <Copy muted>Includes model links and workflow inputs.</Copy>
          {!!error && <Notice title={error} />}
          <Action testID="environment-export" kind="primary" fill loading={form.busy} onPress={share}>
            {error ? 'Retry' : 'Save file'}
          </Action>
        </>
      )}
    </Sheet>
  );
}
