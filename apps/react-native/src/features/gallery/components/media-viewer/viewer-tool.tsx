import { GlassScope } from '@/components/ui/design-system/glass';
import { designColors, type DesignMode } from '@/constants/design-tokens';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { draftTarget } from '@/features/workflow/services/reuse-source';
import { showToast } from '@/utils/toast';
import { useBottomSheetModal } from '@gorhom/bottom-sheet';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useLayoutEffect, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';

import { ShareWork } from './share-work';
import type { ViewerSource } from './use-media-viewer-actions';
import { AssetAgent } from '@/features/ai-assistant/components/asset-agent';
import { ReuseSettings } from '@/features/generation/components/reuse-settings';

export interface ViewerTool {
  kind: 'assistant' | 'parameters' | 'share';
  source?: ViewerSource;
  asset: MediaAsset;
}
interface Props {
  tool: ViewerTool;
  mode: DesignMode;
  onClose: () => void;
  onAsk?: () => void;
  onPreview?: () => void;
  onLeave: (afterClose: () => void, enterEditor?: boolean) => void;
  backRef: RefObject<(() => void) | undefined>;
}

const run = '/workflow/[serverId]/run/[workflowId]';
const unavailable = () => showToast.info('Settings unavailable', 'Return to the image and check its saved parameters.');

/** Keep the native viewer open behind both tools. Only a confirmed change of
 * destination leaves it. Revalidate at both ends of the native dismissal. */
export function ViewerToolLayer({ tool, mode, onClose, onLeave, backRef, onAsk, onPreview }: Props) {
  const { asset, kind } = tool;
  const { dismiss } = useBottomSheetModal();
  useLayoutEffect(() => {
    backRef.current = kind === 'assistant' ? onClose : () => dismiss();
    return () => {
      backRef.current = undefined;
    };
  }, [kind, onClose, dismiss, backRef]);
  const edit = (id: string, nodeId?: string) => {
    if (id !== asset.id || !draftTarget(asset)) {
      onClose();
      unavailable();
      return;
    }
    onLeave(
      () => {
        const target = draftTarget(asset);
        if (!target) {
          unavailable();
          return false;
        }
        router.push({
          pathname: run,
          params:
            kind === 'assistant' ? { ...target, ask: '1' } : nodeId ? { ...target, targetNodeId: nodeId } : target,
        });
      },
      kind === 'parameters' && !nodeId,
    );
  };
  const restored = (serverId: string, workflowId: string) => {
    // Parameters has checked the new copy when its own sheet closed. The
    // viewer still has a separate native dismissal to finish before routing.
    const connection = () => useServersStore.getState().servers.find((server) => server.id === serverId);
    const binding = () =>
      useWorkflowStore.getState().bindings.find((item) => item.serverId === serverId && item.id === workflowId);
    const destination = connection();
    const copyId = binding()?.assetId;
    onLeave(() => {
      if (!copyId || binding()?.assetId !== copyId || !sameConnection(destination, connection())) {
        showToast.info('The connection or workflow changed. Check your workflow library.');
        return;
      }
      router.push({ pathname: run, params: { serverId, workflowId } });
    });
  };
  const colors = designColors[mode];
  return (
    <GlassScope mode={mode}>
      {kind === 'share' ? (
        <ShareWork source={tool.source ?? { asset, canOpen: false }} onClose={onClose} onLeave={onLeave} />
      ) : kind === 'assistant' ? (
        <View
          style={[styles.cover, { backgroundColor: colors.paper }]}
          accessibilityViewIsModal
          testID="viewer-assistant"
        >
          <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
          <AssetAgent
            assetId={asset.id}
            onClose={onClose}
            onOpenSettings={() => onLeave(() => router.push('/settings/ai-assistant'))}
            onOpenDraft={edit}
          />
        </View>
      ) : (
        <ReuseSettings
          assetId={asset.id}
          onClose={onClose}
          onStartEditing={edit}
          onRestored={restored}
          onOpenWorkflow={restored}
          onAsk={onAsk}
          onPreview={onPreview}
        />
      )}
    </GlassScope>
  );
}
const styles = StyleSheet.create({ cover: { ...StyleSheet.absoluteFill, justifyContent: 'center' } });
