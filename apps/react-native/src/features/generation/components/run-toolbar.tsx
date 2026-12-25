import { useMotionReduced } from '@/components/ui/design-system/interaction-motion';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { UndoBar } from '@/components/ui/design-system/undo-bar';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Continue, Shutter, Workflow, Queue } from '@/constants/icons';
import { useNodeDisplayModel } from '@/features/comfy-node/components/node-display/node-display-provider';
import type { Size } from '@/features/gallery/components/media-viewer/transition-geometry';
import type { ReuseSlot } from '@/features/gallery/components/media-viewer/viewer-reuse';
import { useGenerationQueue, useGenerationStatus } from '@/features/generation/context/generation-context';
import { usePageGutter } from '@/hooks/use-device-layout';
import { useContentInsets } from '@/hooks/use-floating-insets';
import { memo, useLayoutEffect, useState, type ComponentProps } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { type SharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useResultVisibility } from './media-preview/use-result-visibility';
import type { RunEntrance } from './run-entrance';
import { useActionSwitch } from './run-actions-motion';
import { Ticket } from './run-receipt';
import { RunTask } from './run-task';

const capsule = {
  borderRadius: t.height.action / 2,
  minHeight: t.height.action,
  overflow: 'hidden',
  justifyContent: 'center',
  flexGrow: 1,
} as const;
const row = {
  flexDirection: 'row',
  gap: t.layout.related,
  alignItems: 'center',
  justifyContent: 'center',
  paddingHorizontal: t.layout.label,
} as const;
const layer = { ...StyleSheet.absoluteFill, ...row };
const quiet = {
  pointerEvents: 'none',
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

interface ToolbarProps {
  entrance?: RunEntrance['footer'];
  onGenerate: () => void;
  onNodes: () => void;
  onQueue: () => void;
  onEdit: () => void;
  onReuse?: () => void;
  results: boolean;
  resultsVisible: boolean;
  viewer?: SharedValue<number>;
  onReuseLayout: (slot: ReuseSlot | undefined) => void;
  firstDisplay?: string;
  selectedId?: string;
  fromDraft?: boolean;
  progressOnly?: boolean;
  automatic?: boolean;
  onEngage?: () => void;
  post?: ComponentProps<typeof Ticket>;
}

/** The two hit areas survive the edit/results handoff. The caption, subject
 * and available action must still agree at finger-up. */
export const RunToolbar = memo(function RunToolbar({
  entrance,
  onGenerate,
  onNodes,
  onQueue,
  onEdit,
  onReuse,
  results,
  resultsVisible,
  viewer,
  onReuseLayout,
  firstDisplay,
  selectedId,
  fromDraft,
  progressOnly,
  automatic,
  onEngage,
  post,
}: ToolbarProps) {
  const c = useDesign();
  const { undo } = useNodeDisplayModel();
  const insets = useContentInsets();
  const { status, generatedMedia, resultsKey } = useGenerationStatus();
  const { submitting } = useGenerationQueue();
  const { right: safeRight } = useSafeAreaInsets();
  const bottom = Math.max(insets.bottom, t.layout.field);
  const gutter = usePageGutter();
  const [slot, setSlot] = useState<Size>();
  const screen = useWindowDimensions();
  const [measured, setWidth] = useState(0);
  const width = measured || screen.width;
  const reduced = useMotionReduced();
  const reuse = results && !!generatedMedia.length && !progressOnly;
  const viewing = reuse || !!progressOnly;
  const edit = useActionSwitch(viewing, !!automatic, false, reduced);
  const create = useActionSwitch(viewing, !!automatic, true, reduced);
  useLayoutEffect(() => {
    onReuseLayout(reuse && slot ? { ...slot, right: safeRight + gutter, bottom } : undefined);
  }, [onReuseLayout, reuse, slot, safeRight, bottom, gutter]);

  const covered = !!viewer;
  const buttons = useResultVisibility(viewer, 'source');
  const busy = submitting || status === 'downloading';
  const disabled = covered || (viewing ? reuse && !onReuse : busy);

  const sending = submitting && !viewing && !resultsVisible;
  const generateTitle = sending ? 'Submitting' : 'Generate';
  const outputTitle = progressOnly ? 'Queue' : 'Reuse settings';
  const right = viewing ? outputTitle : generateTitle;
  const tight = width / screen.fontScale < 240;
  const narrow = width < 370 || width / screen.fontScale < 330;
  const editTitle = fromDraft ? 'Edit draft' : 'Edit workflow';
  const key = usePressTarget(
    viewing ? 'edit' : 'nodes',
    covered ? undefined : viewing ? onEdit : onNodes,
    edit.ready,
    onEngage,
  );
  const primary = usePressTarget(
    JSON.stringify([right, resultsKey, viewing ? selectedId : null]),
    disabled ? undefined : progressOnly ? onQueue : reuse ? onReuse : onGenerate,
    create.ready,
    onEngage,
  );
  const keyStyle = [capsule, { backgroundColor: c.weak }];
  const leftSize = narrow || tight ? 'label' : 'section';
  const leftText = { fontFamily: t.font.medium, flexShrink: 1, textAlign: 'center', letterSpacing: -0.32 } as const;
  const rightText = { ...leftText, color: c.onSolid };
  return (
    <Animated.View
      testID="run-toolbar"
      pointerEvents="box-none"
      onLayout={({ nativeEvent: { layout } }) => setWidth(layout.width)}
      style={[
        {
          flexShrink: 0,
          backgroundColor: c.paper,
          paddingHorizontal: gutter,
          paddingTop: t.print.rowTiny,
          paddingBottom: bottom,
        },
        entrance,
      ]}
    >
      <UndoBar offer={undo.current} onUndo={undo.undo} />
      {!progressOnly && <RunTask resultsVisible={resultsVisible} onPress={onQueue} />}
      <Animated.View
        testID="run-result-actions"
        style={buttons}
        pointerEvents={covered ? 'none' : 'auto'}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      >
        <View style={{ flexDirection: 'row', alignItems: 'stretch', gap: t.layout.rowY, minHeight: t.height.action }}>
          <PressSurface
            testID={viewing ? 'run-edit-workflow' : 'run-browse-nodes'}
            accessibilityRole="button"
            accessibilityLabel={viewing ? (fromDraft ? 'Edit draft' : 'Edit original workflow') : 'Nodes'}
            disabled={covered}
            {...key}
            outerStyle={{ width: viewing ? '38%' : '34%', minWidth: 92 }}
            style={keyStyle}
          >
            {(!reduced || !viewing) && (
              <Animated.View {...quiet} style={[viewing ? layer : row, edit.createStyle]}>
                {!tight && <Workflow size={t.icon.large} color={c.ink} />}
                <Copy numberOfLines={2} size={leftSize} style={leftText}>
                  Nodes
                </Copy>
              </Animated.View>
            )}
            {(!reduced || viewing) && (
              <Animated.View {...quiet} style={[viewing ? row : layer, edit.resultStyle]}>
                <Copy numberOfLines={2} size={leftSize} style={leftText}>
                  {tight ? 'Edit' : editTitle}
                </Copy>
              </Animated.View>
            )}
          </PressSurface>
          <View
            collapsable={false}
            testID="run-action-slot"
            onLayout={({
              nativeEvent: {
                layout: { width: w, height: h },
              },
            }) => {
              if (w > 0 && h > 0)
                setSlot((prev) => (prev?.width === w && prev.height === h ? prev : { width: w, height: h }));
            }}
            style={{ flex: 1 }}
          >
            <PressSurface
              testID={reuse ? 'run-reuse-settings' : progressOnly ? 'run-open-queue' : 'generate-button'}
              accessibilityRole="button"
              accessibilityLabel={right}
              accessibilityState={{ disabled, busy: !viewing && busy }}
              disabled={disabled}
              {...primary}
              outerStyle={{ flexGrow: 1 }}
              style={[
                capsule,
                { backgroundColor: c.solid, opacity: disabled && !covered && !sending ? t.opacity.pressed : 1 },
              ]}
            >
              <Animated.View {...quiet} style={[viewing ? layer : row, create.createStyle]}>
                <View style={{ display: sending || tight ? 'none' : 'flex' }}>
                  <Shutter
                    size={t.icon.pinHeader}
                    color={c.onSolid}
                    strokeWidth={iconStroke(t.icon.pinHeader)}
                    eventKey={firstDisplay}
                  />
                </View>
                {sending && post ? (
                  <Ticket {...post} />
                ) : sending ? (
                  <RotatingSpinner size="sm" color={c.onSolid} />
                ) : null}
                {(!reduced || !viewing) && (
                  <Copy numberOfLines={2} size={narrow ? 'label' : 'section'} style={rightText}>
                    {generateTitle}
                  </Copy>
                )}
              </Animated.View>
              {(!reduced || viewing) && (
                <Animated.View {...quiet} style={[viewing ? row : layer, create.resultStyle]}>
                  {!tight &&
                    (progressOnly ? (
                      <Queue size={t.icon.large} color={c.onSolid} />
                    ) : (
                      <Continue size={t.icon.large} color={c.onSolid} />
                    ))}
                  <Copy numberOfLines={2} size={narrow ? 'label' : 'section'} style={rightText}>
                    {outputTitle}
                  </Copy>
                </Animated.View>
              )}
            </PressSurface>
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
});
