import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ChevronRight, Lock, Stop, X } from '@/constants/icons';
import { WorkflowPrint } from '@/features/workflow/components/workflow-print';
import { shortId } from '@/utils/format';
import { Image } from 'expo-image';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useMotionReduced } from '@/components/ui/design-system/interaction-motion';
import Animated, { LinearTransition } from 'react-native-reanimated';

const move = LinearTransition.duration(277);
const preview = {
  width: t.height.touch,
  aspectRatio: 4 / 5,
  borderRadius: t.radius.choiceThumb,
  overflow: 'hidden',
} as const;

export type QueueOperation = 'stop' | 'remove' | 'download';
export function QueueRow({
  promptId,
  title,
  detail,
  locked = false,
  readOnly = false,
  workflowId,
  image,
  onOpen,
  onAction,
  action,
  busy,
}: {
  promptId: string;
  title: string;
  detail: string;
  locked?: boolean;
  readOnly?: boolean;
  workflowId?: string;
  image?: string;
  onOpen?: () => void;
  action?: QueueOperation;
  onAction?: () => void;
  busy?: boolean;
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const [failed, setFailed] = useState<string>();
  const operation = action === 'stop' ? 'Stop job' : action === 'remove' ? 'Remove queued job' : 'Download';
  const open = usePressTarget(JSON.stringify([promptId, workflowId, 'open']), onOpen);
  const button = usePressTarget(JSON.stringify([promptId, workflowId, action]), busy || locked ? undefined : onAction);
  const label = [title, !readOnly && shortId(promptId), detail].filter(Boolean).join(', ');
  const content = (
    <>
      {readOnly ? (
        <View style={{ width: t.height.touch, alignItems: 'center' }}>
          <Lock size={t.icon.medium} color={c.muted} />
        </View>
      ) : (
        <View style={[preview, { backgroundColor: c.well }]}>
          {image && image !== failed ? (
            <Image
              accessible={false}
              style={StyleSheet.absoluteFill}
              source={{ uri: image }}
              contentFit="cover"
              recyclingKey={image}
              onError={() => setFailed(image)}
            />
          ) : (
            <WorkflowPrint id={workflowId ?? promptId} />
          )}
        </View>
      )}
      <View style={{ flex: 1, gap: t.layout.badgeY }}>
        <View
          style={{ flexDirection: 'row', gap: t.layout.label, alignItems: 'baseline', justifyContent: 'space-between' }}
        >
          <Copy size="section" numberOfLines={1} muted={readOnly} style={{ fontFamily: t.font.medium, flexShrink: 1 }}>
            {title}
          </Copy>
          {!readOnly && (
            <Copy muted size="metadata" numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
              #{shortId(promptId)}
            </Copy>
          )}
        </View>
        <Copy muted size="label">
          {detail}
        </Copy>
      </View>
    </>
  );
  const row = {
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.layout.field,
    paddingVertical: t.layout.related,
    minHeight: t.height.field,
  } as const;
  return (
    <Animated.View
      layout={reduced ? undefined : move}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderColor: c.subtle,
        borderBottomWidth: StyleSheet.hairlineWidth,
      }}
    >
      {onOpen && !locked ? (
        <PressSurface
          testID={`queue-row-${promptId}`}
          accessibilityRole="button"
          accessibilityLabel={label}
          feedback="wash"
          radius={t.radius.control}
          {...open}
          outerStyle={{ flex: 1, minWidth: 0 }}
          style={row}
        >
          {content}
        </PressSurface>
      ) : (
        <View accessible accessibilityLabel={label} style={[row, { flexBasis: 0, minWidth: 0 }]}>
          {content}
        </View>
      )}
      {locked && !readOnly ? (
        <View style={{ width: t.height.touch, alignItems: 'center' }}>
          <Lock size={t.icon.medium} color={c.muted} />
        </View>
      ) : action === 'download' ? (
        <Action kind="text" testID={`queue-download-${promptId}`} disabled={busy} loading={busy} onPress={onAction}>
          Download
        </Action>
      ) : action ? (
        <PressSurface
          accessibilityRole="button"
          testID={`queue-${action}-${promptId}`}
          accessibilityLabel={`${operation}, ${title}, ${shortId(promptId)}`}
          {...button}
          disabled={busy}
          style={{ width: t.height.touch, height: t.height.touch, alignItems: 'center', justifyContent: 'center' }}
        >
          {action === 'stop' ? (
            <Stop size={t.icon.control} color={c.ink} />
          ) : (
            <X size={t.icon.control} color={c.ink} strokeWidth={iconStroke(t.icon.control)} />
          )}
        </PressSurface>
      ) : onOpen && !readOnly ? (
        <ChevronRight size={t.icon.small} color={c.muted} />
      ) : null}
    </Animated.View>
  );
}
