import { useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/self-ui/confirm-dialog';

export function useFileIssue(current: () => boolean, choose: () => void) {
  const [problem, setProblem] = useState<{ owner: () => boolean; description: string; open: boolean }>();
  const choosing = useRef(false);
  const problemHere = problem?.owner === current ? problem : null;
  const show = (description = 'This file could not be read.') => {
    if (!current()) return;
    choosing.current = false;
    setProblem({ owner: current, description, open: true });
  };
  const close = () => setProblem((last) => last && { ...last, open: false });
  const dialog = problemHere && (
    <ConfirmDialog
      isOpen={problemHere.open}
      title="Can’t use this file"
      description={problemHere.description}
      confirmText="Choose another"
      onConfirm={() => {
        choosing.current = true;
        close();
      }}
      onClose={close}
      onDismiss={() => {
        if (choosing.current && current()) choose();
        choosing.current = false;
        setProblem(undefined);
      }}
    />
  );
  return { show, dialog };
}
