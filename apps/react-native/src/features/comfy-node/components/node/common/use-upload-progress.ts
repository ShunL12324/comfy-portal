import { useRef, useState, useLayoutEffect } from 'react';
import { useNodeForm } from './node-form';
import { useProgressFill } from '@/components/ui/design-system/interaction-motion';

export type UploadSource = { name: string; uri: string };
type Phase = 'Preparing' | 'Converting' | 'Uploading' | 'Upload failed';
type Transfer = { owner?: object; cancel: () => void | Promise<void> };

/**
 * An upload owns its progress, completion and cancel button. Native cancellation may
 * finish after a replacement has already started, so detach it before awaiting anything.
 */
export function useUploadProgress(owner?: object) {
  const form = useNodeForm();
  const active = useRef<Transfer | null>(null);
  const [shown, setShown] = useState<{
    transfer: Transfer;
    progress: number;
    file: UploadSource;
    phase: Phase;
    retry?: () => void;
  } | null>(null);
  const progress = shown?.transfer.owner === owner ? (shown?.progress ?? null) : null;
  const { fill } = useProgressFill(progress ?? 0);

  // Only an open form owns an interactive transfer. A system share outside
  // an editor continues to belong to the original target across a remount.
  const end = useRef<(() => void) | undefined>(undefined);
  const detach = () => {
    active.current = null;
    end.current?.();
    end.current = undefined;
  };
  useLayoutEffect(() => {
    if (!form) return;
    return () => {
      const transfer = active.current;
      if (!transfer || transfer.owner !== owner) return;
      detach();
      try {
        void Promise.resolve(transfer.cancel()).catch(() => {});
      } catch {
        /* already finished */
      }
    };
  }, [form, owner]);

  const begin = (cancel: Transfer['cancel'], file: UploadSource, phase: Phase = 'Uploading') => {
    const transfer = { cancel, owner };
    end.current?.();
    end.current = form?.beginTransfer();
    active.current = transfer;
    setShown({ transfer, file, phase, progress: 0 });
    let failed = false;
    const current = () => active.current === transfer;
    return {
      current,
      phase(next: Phase) {
        if (!current() || failed) return;
        setShown((previous) => (previous?.transfer === transfer ? { ...previous, phase: next } : previous));
      },
      fail(again: () => void) {
        if (!current() || failed) return;
        failed = true;
        const retry = () => {
          if (!current()) return;
          detach();
          setShown(null);
          again();
        };
        setShown((previous) =>
          previous?.transfer === transfer ? { ...previous, phase: 'Upload failed', retry } : previous,
        );
      },
      report(progress: number) {
        if (!current() || failed || !Number.isFinite(progress)) return;
        progress = Math.max(0, Math.min(1, progress));
        setShown((previous) =>
          previous?.transfer === transfer && previous.progress !== progress ? { ...previous, progress } : previous,
        );
      },
      finish() {
        if (!current() || failed) return;
        detach();
        setShown(null);
      },
    };
  };

  const cancel = async () => {
    // An already dispatched press on the old button must not cancel the new transfer.
    if (!shown || shown.transfer.owner !== owner || active.current !== shown.transfer) return;
    detach();
    setShown(null);
    try {
      await shown.transfer.cancel();
    } catch {
      // The transport may already be finished. Its late response is also discarded.
    }
  };

  return { transfer: progress === null ? null : shown, progress, progressStyle: fill, begin, cancel };
}
