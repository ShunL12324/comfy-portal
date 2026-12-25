import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { saveWorkflowDetails, WorkflowDetailsChanged } from '@/features/workflow/services/save-workflow-details';
import { historyRuns } from '@/features/generation/utils/run-history';
import { workTitle } from '@/features/generation/utils/result-labels';
import { belongsToServer } from '@/features/generation/utils/job-identity';
import type { Server } from '@/features/server/types';
import { useServersStore } from '@/features/server/stores/server-store';
import { useMediaStore, type MediaAsset } from '@/features/gallery/stores/media-store';
import { router, usePathname } from 'expo-router';
import * as MediaLibrary from '@/services/media-library';
import { showToast } from '@/utils/toast';
import * as Sharing from 'expo-sharing';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import type { MediaViewerItem } from './media-viewer-utils';

type Busy = 'save' | 'share' | 'thumbnail' | null;

/** Whether a share sheet exists here. Web only shares where the browser has one. */
export function useCanShare() {
  const [canShare, setCanShare] = useState(false);
  useEffect(() => {
    let active = true;
    Sharing.isAvailableAsync()
      .then((available) => active && setCanShare(available))
      .catch(() => active && setCanShare(false));
    return () => {
      active = false;
    };
  }, []);
  return canShare;
}

/** Asks for Photos access, explaining a refusal in a toast; true when saving may go ahead. */
export async function ensureSavePermission(): Promise<boolean> {
  const permission = await MediaLibrary.requestPermissionsAsync();
  if (permission.granted) return true;
  showToast.error(
    'Photos access needed',
    permission.canAskAgain
      ? 'Allow access to save media to your library.'
      : 'Turn on Photos access for Comfy Portal in Settings.',
  );
  return false;
}

interface ViewerContext {
  workflowId?: string;
  serverId?: string;
  current?: MediaViewerItem;
  items?: readonly MediaViewerItem[];
}

export interface ViewerSource {
  asset: MediaAsset;
  serverName?: string;
  workflowName?: string;
  canOpen: boolean;
}

/** Names can change. A reused server id or a new binding must never stand in for the original. */
function originalServer(servers: Server[], asset: MediaAsset | undefined) {
  if (!asset) return;
  const target = { serverId: asset.serverId, destination: asset.metadata.destination };
  return servers.find((server) => belongsToServer(target, server));
}

function workflowFor(
  state: ReturnType<typeof useWorkflowStore.getState>,
  asset: MediaAsset | undefined,
  { serverId, workflowId }: ViewerContext,
) {
  if (!asset || (serverId && serverId !== asset.serverId) || (workflowId && workflowId !== asset.workflowId)) return;
  const source = asset.metadata.producedBy;
  if (
    (source?.serverId && source.serverId !== asset.serverId) ||
    (source?.workflowBindingId && source.workflowBindingId !== asset.workflowId)
  )
    return;
  if (
    source?.workflowAssetId &&
    !state.bindings.some(
      (binding) =>
        binding.id === asset.workflowId &&
        binding.serverId === asset.serverId &&
        binding.assetId === source.workflowAssetId,
    )
  )
    return;
  return state.workflow.find((entry) => entry.id === asset.workflowId && entry.serverId === asset.serverId);
}

/** The bar and Results share the same file actions. Each instance accepts one tap at a time. */
export function useMediaViewerActions(context: ViewerContext) {
  const { current, items } = context;
  const canShare = useCanShare();
  const [busy, setBusy] = useState<Busy>(null);
  const lock = useRef(false);
  const path = usePathname();
  const asset = useMediaStore(({ assets }) => {
    if (!current) return;
    if (current.assetId) return assets.find((entry) => entry.id === current.assetId && entry.path === current.uri);
    // A legacy URI cannot identify one of several runs that reused it.
    let match: MediaAsset | undefined;
    for (const entry of assets) {
      if (entry.path !== current.uri) continue;
      if (match) return;
      match = entry;
    }
    return match;
  });
  // A Gallery page can span many connections and jobs. Only offer a
  // comparison between visible stills with the same recorded job identity.
  const library = useMediaStore(({ assets }) =>
    items && asset?.kind === 'image' && asset.metadata.promptId ? assets : undefined,
  );
  const comparison = useMemo(() => {
    if (!items || !library || !asset || !current?.assetId) return;
    const group = library.filter(
      (other) =>
        other.serverId === asset.serverId &&
        other.workflowId === asset.workflowId &&
        other.metadata.promptId === asset.metadata.promptId &&
        other.metadata.destination === asset.metadata.destination,
    );
    if (group.length < 2) return;
    // Match History even when the Gallery has newest-first sorting. A hidden
    // clip still occupies its own number in the original run.
    const positions = new Map(historyRuns(group)[0]?.items.map((item) => [item.assetId, item.ordinal]));
    const stills = new Map(group.filter((record) => record.kind === 'image').map((record) => [record.id, record]));
    const frames = items.filter(
      ({ assetId, uri, kind }) => kind === 'image' && assetId && stills.get(assetId)?.path === uri,
    );
    if (frames.length < 2) return;
    frames.sort((left, right) => (positions.get(left.assetId) ?? 0) - (positions.get(right.assetId) ?? 0));
    const index = frames.findIndex((item) => item.assetId === current.assetId);
    if (index < 0) return;
    const labels = frames.map(({ assetId }) => ({
      title: workTitle(stills.get(assetId!)?.metadata) || 'Image',
      ordinal: positions.get(assetId),
    }));
    return { frames, labels, index };
  }, [asset, items, current, library]);
  const serverName = useServersStore((state) => originalServer(state.servers, asset)?.name);
  const workflow = useWorkflowStore((state) =>
    serverName === undefined ? undefined : workflowFor(state, asset, context),
  );
  const source: ViewerSource | undefined = asset && {
    asset,
    serverName: asset.metadata.producedBy?.serverName || serverName,
    workflowName: asset.metadata.producedBy?.workflowName || workflow?.name,
    canOpen: !!workflow,
  };

  const perform = useCallback(async (action: NonNullable<Busy>, operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(action);
    try {
      await operation();
    } finally {
      lock.current = false;
      setBusy(null);
    }
  }, []);

  const save = useCallback(
    (item: MediaViewerItem) =>
      perform('save', async () => {
        try {
          if (!(await ensureSavePermission())) return;
          await MediaLibrary.saveToLibraryAsync(item.uri);
          showToast.success(Platform.OS === 'web' ? 'Download started' : 'Saved to Photos');
        } catch {
          showToast.error(Platform.OS === 'web' ? 'Download failed' : 'Could not save to Photos');
        }
      }),
    [perform],
  );

  const share = useCallback(
    (item: MediaViewerItem) =>
      perform('share', async () => {
        try {
          await Sharing.shareAsync(item.uri);
        } catch {
          // A cancelled system share can reject. It has no success or failure receipt.
        }
      }),
    [perform],
  );

  // Check again at the actual tap and after the viewer's dismissal. A different
  // binding with the same display name is never a substitute for the original.
  const stillAvailable = () => {
    if (!asset || !workflow) return false;
    const latest = useMediaStore.getState().assets.find((entry) => entry.id === asset.id && entry.path === asset.path);
    return (
      !!latest &&
      latest.serverId === asset.serverId &&
      latest.workflowId === asset.workflowId &&
      latest.metadata.destination === asset.metadata.destination &&
      !!originalServer(useServersStore.getState().servers, latest) &&
      !!workflowFor(useWorkflowStore.getState(), latest, context)
    );
  };

  const canSetThumbnail = !!workflow && current?.kind === 'image' && asset?.kind === 'image';
  const setThumbnail = (item: MediaViewerItem) =>
    perform('thumbnail', async () => {
      if (!canSetThumbnail || !workflow || item.kind !== 'image' || item.uri !== current?.uri) return;
      try {
        await saveWorkflowDetails(workflow, { thumbnail: item.uri }, stillAvailable);
        showToast.success('Thumbnail updated');
      } catch (error) {
        showToast.error(
          'Could not update thumbnail',
          error instanceof WorkflowDetailsChanged
            ? 'This workflow changed. Reopen it to review the current thumbnail.'
            : 'The previous thumbnail was kept. Try again.',
        );
      }
    });

  const openWorkflow = () => {
    if (!asset || !stillAvailable()) {
      showToast.info('Workflow unavailable', 'The saved result is still in Gallery.');
      return;
    }
    const destination = {
      pathname: '/workflow/[serverId]/run/[workflowId]' as const,
      params: { serverId: asset.serverId, workflowId: asset.workflowId },
    };
    if (!context.workflowId) router.navigate(destination);
    else if (path.endsWith('/run/history')) router.dismissTo(destination);
    // Results is already on this workflow. Closing the viewer is enough.
  };
  return { canShare, canSetThumbnail, source, busy, save, share, setThumbnail, openWorkflow, comparison };
}
