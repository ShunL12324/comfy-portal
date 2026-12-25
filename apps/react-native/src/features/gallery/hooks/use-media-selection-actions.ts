import * as MediaLibrary from '@/services/media-library';
import { showToast } from '@/utils/toast';
import * as Sharing from 'expo-sharing';
import { useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { ensureSavePermission, useCanShare } from '../components/media-viewer/use-media-viewer-actions';
import { MediaDeletionError, mediaDeletionMessage } from '../utils/media-deletion';
import { batchSaveSummary, type BatchAction } from '../utils/media-selection';
import type { MediaAsset } from '../stores/media-store';
import type { MediaSelection } from './use-media-selection';

type SelectionItem = { id: string; uri: string };

/** Gallery and History share a single batch, including any items outside the current filter. */
export function useMediaSelectionActions(
  selection: MediaSelection,
  onDelete: (uris: string[], assetIds: readonly string[]) => Promise<void>,
  collection: readonly Pick<MediaAsset, 'id' | 'path'>[],
) {
  const paths = useMemo(() => new Map(collection.map((asset) => [asset.id || asset.path, asset.path])), [collection]);
  const canShare = useCanShare();
  const [busy, setBusy] = useState<BatchAction | null>(null);
  // State alone does not prevent two taps in the same render from starting overlapping saves.
  const running = useRef(false);
  const [pending, setPending] = useState<SelectionItem[] | null>(null);
  const [deleteError, setDeleteError] = useState<string>();

  const execute = async (action: BatchAction, operation: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(action);
    try {
      await operation();
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const save = async (items: SelectionItem[]) => {
    try {
      if (!(await ensureSavePermission())) return;
    } catch {
      showToast.error('Could not check Photos access', 'Try again.');
      return;
    }
    const saved: string[] = [];
    for (const { id, uri } of items) {
      try {
        await MediaLibrary.saveToLibraryAsync(uri);
        saved.push(id);
      } catch {
        // Keep failures selected so a retry cannot save successful items twice.
      }
    }
    const summary = batchSaveSummary({ saved: saved.length, total: items.length, web: Platform.OS === 'web' });
    if (saved.length === items.length) {
      showToast.success(summary);
      selection.end();
    } else {
      selection.deselect(saved);
      showToast.error(summary, 'The remaining items are still selected. Try again.');
    }
  };

  const confirmDelete = async () => {
    if (!pending?.length) return;
    await execute('delete', async () => {
      setDeleteError(undefined);
      try {
        await onDelete(
          pending.map((item) => item.uri),
          pending.map((item) => item.id),
        );
        setPending(null);
        selection.end();
      } catch (error) {
        if (error instanceof MediaDeletionError) {
          const failed = new Set(error.failed);
          const remaining = pending.filter((item) => failed.has(item.uri));
          selection.deselect(pending.filter((item) => !failed.has(item.uri)).map((item) => item.id));
          setPending(remaining.length ? remaining : null);
          setDeleteError(mediaDeletionMessage(remaining.length));
        } else {
          setDeleteError('Could not delete the selected items. Try again.');
        }
      }
    });
  };

  const run = (action: BatchAction) => {
    if (running.current || pending || !selection.selected.length) return;
    const items = selection.selected.flatMap((id): SelectionItem[] => {
      const uri = paths.get(id);
      return uri ? [{ id, uri }] : [];
    });
    if (!items.length) return;
    if (action === 'save') void execute('save', () => save(items));
    else if (action === 'share') {
      if (!canShare || items.length !== 1) return;
      // Dismissing the share sheet rejects on some platforms.
      void execute('share', () => Sharing.shareAsync(items[0].uri).catch(() => undefined));
    } else {
      // Freeze this exact batch, independent of changes to the underlying grid while confirming.
      setDeleteError(undefined);
      setPending(items);
    }
  };

  return {
    canShare,
    busy,
    run,
    confirming: pending?.length ?? null,
    deleteError,
    confirmDelete,
    closeConfirm: () => {
      if (!running.current) setPending(null);
    },
  };
}

export type MediaSelectionActions = ReturnType<typeof useMediaSelectionActions>;
