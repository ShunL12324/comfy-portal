import { MessageCircle } from '@/constants/icons';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { useVideoStill } from '@/features/gallery/hooks/use-video-still';
import type { MediaAsset } from '@/features/gallery/stores/media-store';
import { workTitle, workName } from '@/features/generation/utils/result-labels';
import { Image } from 'expo-image';
import { View } from 'react-native';

export function WorkPrint({
  uri,
  video,
  id,
  large = false,
}: {
  uri: string;
  video: boolean;
  id?: string;
  large?: boolean;
}) {
  const still = useVideoStill(video ? uri : undefined);
  const preview = video ? still : uri;
  return (
    <Image
      recyclingKey={id ?? uri}
      source={preview ? { uri: preview } : undefined}
      accessible={false}
      contentFit="cover"
      style={{
        width: large ? t.height.touch + t.layout.inset : t.height.touch - t.layout.label,
        aspectRatio: 4 / 5,
        borderRadius: t.radius.choiceThumb,
      }}
    />
  );
}

export function WorkHeader({
  asset,
  server,
  workflow,
  onAsk,
  onPreview,
}: {
  asset: MediaAsset;
  server?: string;
  workflow?: string;
  onAsk?: () => void;
  onPreview?: () => void;
}) {
  const { producedBy } = asset.metadata;
  const title = workTitle(asset.metadata) || (asset.kind === 'video' ? 'Video' : 'Image');
  const label = [workName(producedBy?.workflowName || workflow), workName(producedBy?.serverName || server)]
    .filter(Boolean)
    .join(' · ');
  const preview = <WorkPrint uri={asset.path} video={asset.kind === 'video'} id={asset.id} large />;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.inset }}>
      {onPreview ? (
        <PressSurface
          accessibilityRole="button"
          accessibilityLabel="Check original"
          radius={t.radius.choiceThumb}
          onPress={onPreview}
        >
          {preview}
        </PressSurface>
      ) : (
        preview
      )}
      <View style={{ flex: 1, gap: t.layout.label }}>
        <Copy size="section" numberOfLines={2} style={{ fontFamily: t.font.medium }}>
          {title}
        </Copy>
        <Copy muted size="label" numberOfLines={2}>
          {label || 'Saved locally'}
        </Copy>
      </View>
      {onAsk && <Action testID="reuse-ask" kind="text" icon={MessageCircle} label="Ask assistant" onPress={onAsk} />}
    </View>
  );
}
