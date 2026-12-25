import { Action, Copy, StateIcon, useDesign } from '@/components/ui/design-system/primitives';
import { Sheet } from '@/components/ui/design-system/overlays';
import { designTokens as t } from '@/constants/design-tokens';
import { displayedParameter } from '@/features/workflow/utils/run-nodes';
import type { PortalIcon } from '@/constants/icons';
import { View } from 'react-native';
import { useState } from 'react';
import { Image } from 'expo-image';
import Animated from 'react-native-reanimated';
import type { useUploadProgress } from './use-upload-progress';

type Progress = Omit<ReturnType<typeof useUploadProgress>, 'begin'>;
interface Props {
  icon: PortalIcon;
  kind: 'image' | 'video' | 'audio';
  state: Progress;
}

/** Keep the chosen file on its own sheet over the original input. The
 * previous value underneath remains unchanged until Apply. */
export function UploadSheet({ icon, kind, state }: Props) {
  const { transfer, progress, progressStyle, cancel } = state;
  // A bad local image can finish converting before the sheet reaches its first snap point.
  // Keep that file and phase in place until dismissal. Never expose an empty "Uploading"
  // heading over the incoming read error or dispatch a second action from the outgoing sheet.
  const [face, setFace] = useState(transfer);
  if (transfer && (face?.phase !== transfer.phase || face.file !== transfer.file)) setFace(transfer);
  const content = transfer ?? face;
  if (!content) return null;
  const exiting = !transfer;
  return (
    <Sheet
      open={!exiting}
      title={content.phase}
      stackBehavior="push"
      onClose={cancel}
      onDismiss={() => {
        if (!transfer) setFace(null);
      }}
    >
      <View
        style={{ gap: t.layout.field }}
        pointerEvents={exiting ? 'none' : 'auto'}
        accessibilityElementsHidden={exiting}
        importantForAccessibility={exiting ? 'no-hide-descendants' : 'auto'}
      >
        <UploadOverlay
          transfer={content}
          kind={kind}
          icon={icon}
          onCancel={cancel}
          progress={progress ?? content.progress}
          progressStyle={progressStyle}
          exiting={exiting}
        />
      </View>
    </Sheet>
  );
}

export function UploadOverlay({
  icon,
  kind,
  transfer,
  progress,
  progressStyle,
  onCancel,
  exiting,
}: Omit<Props, 'state'> & {
  transfer: NonNullable<Progress['transfer']>;
  progress: number;
  progressStyle: Progress['progressStyle'];
  onCancel: () => void;
  exiting: boolean;
}) {
  const c = useDesign();
  const sending = transfer.phase === 'Uploading';
  const percent = Math.round(progress * 100);
  const name = displayedParameter(kind, transfer.file.name);
  return (
    <>
      <View style={{ flexDirection: 'row', gap: t.layout.field, alignItems: 'center' }}>
        {kind === 'image' ? (
          <Image
            source={{ uri: transfer.file.uri }}
            recyclingKey={transfer.file.uri}
            contentFit="cover"
            style={{ width: t.print.mini, aspectRatio: 4 / 5, borderRadius: t.gallery.radius, backgroundColor: c.well }}
          />
        ) : (
          <StateIcon icon={icon} size={t.icon.hero} />
        )}
        <View style={{ flex: 1, gap: t.layout.related }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
            <Copy style={{ fontFamily: t.font.medium, flex: 1 }} ellipsizeMode="middle" numberOfLines={2}>
              {name}
            </Copy>
            {sending && (
              <Copy muted size="metadata" style={{ fontVariant: ['tabular-nums'] }}>
                {percent}%
              </Copy>
            )}
          </View>
          {sending && (
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={'Uploading ' + kind}
              accessibilityValue={{ min: 0, max: 100, now: percent }}
              style={{
                height: t.layout.label,
                backgroundColor: c.line,
                overflow: 'hidden',
                borderRadius: t.radius.small,
              }}
            >
              <Animated.View
                testID={exiting ? undefined : kind + '-upload-progress'}
                style={[{ backgroundColor: c.ink, height: '100%' }, progressStyle]}
              />
            </View>
          )}
        </View>
      </View>
      {transfer.retry ? (
        <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
          Couldn’t upload this file. Check the connection and try again.
        </Copy>
      ) : null}
      <Action
        fill
        kind="primary"
        label={exiting ? undefined : transfer.retry ? 'Retry upload' : 'Cancel upload'}
        disabled={exiting}
        onPress={exiting ? onCancel : (transfer.retry ?? onCancel)}
      >
        {transfer.retry ? 'Retry' : 'Cancel'}
      </Action>
    </>
  );
}
