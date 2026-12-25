import { workTitle, workName } from '@/features/generation/utils/result-labels';
import { submittedSeed } from '@/features/workflow/utils/seed-control';
import { ReuseSettings } from '@/features/generation/components/reuse-settings';
import { useState } from 'react';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ArrowUpRight, Film, ImageIcon } from '@/constants/icons';
import { draftTarget, savedAsset } from '@/features/workflow/services/reuse-source';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import { useMediaStore } from '@/features/gallery/stores/media-store';
import { useServersStore } from '@/features/server/stores/server-store';
import { sameConnection } from '@/features/server/utils/connection-identity';
import { useWorkflowStore } from '@/features/workflow/stores/workflow-store';
import { showToast } from '@/utils/toast';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { View } from 'react-native';

export function AssetSource({ assetId, onOpenDraft }: { assetId: string; onOpenDraft?: (assetId: string) => void }) {
  const [parameters, setParameters] = useState(false);
  const c = useDesign();
  const router = useRouter();
  const asset = useMediaStore((s) => s.assets.find((item) => item.id === assetId));
  const server = useServersStore((s) => s.servers.find((item) => item.id === asset?.serverId));
  const binding = useWorkflowStore((s) =>
    s.bindings.find((item) => item.id === asset?.workflowId && item.serverId === asset.serverId),
  );
  const still = useVideoStill(asset?.kind === 'video' ? asset.path : undefined);
  if (!asset) return <Copy muted>Original result unavailable</Copy>;
  const title = workTitle(asset.metadata) || (asset.kind === 'video' ? 'Video' : 'Image');
  const seed = asset.metadata.producedBy?.seed ?? submittedSeed(asset.metadata.workflow);
  const detail = [workName(asset.metadata.producedBy?.workflowName), seed !== undefined && `Seed ${seed}`]
    .filter(Boolean)
    .join(' · ');
  const preview = asset.kind === 'video' ? still : asset.path;
  const Icon = asset.kind === 'video' ? Film : ImageIcon;
  const available = !!binding && !!draftTarget(asset);
  const saved = !!(asset.metadata.workflowKey || asset.metadata.workflow);
  const action = available ? 'Edit a copy' : saved ? 'View parameters' : null;
  const open = () => {
    if (!available && saved && savedAsset(assetId) === asset) {
      setParameters(true);
      return;
    }
    const target = draftTarget(asset);
    if (
      !target ||
      savedAsset(assetId) !== asset ||
      !sameConnection(
        server,
        useServersStore.getState().servers.find((s) => s.id === asset.serverId),
      )
    ) {
      return showToast.info('These settings are no longer available');
    }
    if (onOpenDraft) onOpenDraft(assetId);
    else router.push({ pathname: '/workflow/[serverId]/run/[workflowId]', params: { ...target, ask: '1' } });
  };
  return (
    <>
      <PressSurface
        testID="assistant-source"
        accessibilityRole={action ? 'button' : 'text'}
        accessibilityLabel={[title, detail, action || 'Saved result'].filter(Boolean).join(', ')}
        disabled={!action}
        onPress={action ? open : undefined}
        radius={t.radius.panel}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: t.layout.inset,
          borderRadius: t.radius.panel,
          padding: t.layout.rowY,
          paddingRight: t.layout.inset,
          backgroundColor: c.card,
        }}
      >
        {preview ? (
          <Image
            source={{ uri: preview }}
            recyclingKey={asset.id}
            contentFit="cover"
            style={{ width: t.chat.sourceWidth, aspectRatio: 4 / 5, borderRadius: t.radius.choiceThumb }}
          />
        ) : (
          <Icon size={t.icon.hero} color={c.muted} strokeWidth={iconStroke(t.icon.hero)} />
        )}
        <View style={{ flex: 1, gap: t.layout.label }}>
          <Copy numberOfLines={2} style={{ fontFamily: t.font.semibold }}>
            {title}
          </Copy>
          {!!detail && (
            <Copy muted size="label" numberOfLines={2}>
              {detail}
            </Copy>
          )}
          {action && (
            <Copy size="label" style={{ fontFamily: t.font.medium }}>
              {action}
            </Copy>
          )}
        </View>
        {action && <ArrowUpRight size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.secondary} />}
      </PressSurface>
      {!available && saved && (
        <Copy muted size="label">
          This result has no linked workflow. You can still read its saved parameters.
        </Copy>
      )}
      {parameters && <ReuseSettings assetId={asset.id} onClose={() => setParameters(false)} />}
    </>
  );
}
