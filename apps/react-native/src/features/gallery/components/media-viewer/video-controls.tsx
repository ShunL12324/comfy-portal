import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { usePressTarget } from '@/components/ui/design-system/use-press-target';
import { designTokens as t } from '@/constants/design-tokens';
import { Play, Pause } from '@/constants/icons';
import { withOpacity } from '@/utils/color';
import { clockLabel, videoPlayback, type Clip } from './video-playback';
import { useEffect, useMemo, useSyncExternalStore, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';

/** The mounted page owns its native player. Only the settled page can
 * publish controls, seek or retry. The track lives outside the horizontal
 * pager, so moving the thumb cannot select the neighbouring result. */
export function VideoControls({ clip, enabled, autoPlay }: { clip: Clip; enabled: boolean; autoPlay: boolean }) {
  const c = useDesign();

  const { id, uri } = clip;
  const [width, measure] = useState(0);
  const control = useMemo(() => videoPlayback(clip, autoPlay), [clip, autoPlay]);
  const {
    time: now,
    duration,
    playing,
    failed,
    pending,
  } = useSyncExternalStore(control.subscribe, control.snapshot, control.snapshot);
  useEffect(() => {
    control.allow(enabled);
  }, [enabled, control]);
  const pan = useMemo(
    () =>
      trackGesture(
        enabled && !failed && !!duration && !!width,
        (x, first) => control.move((x - t.icon.control / 2) / Math.max(1, width - t.icon.control), first),
        control.end,
      ),
    [control, width, enabled, duration, failed],
  );
  const end = !!duration && now >= duration;
  const down = usePressTarget(
    JSON.stringify([id, uri, playing]),
    enabled && !failed ? control.toggle : undefined,
    control.available,
  );
  const { retry, seek } = control;
  const progress = duration ? now / duration : 0;
  const length = progress * Math.max(0, width - t.icon.control);
  const text = clockLabel(now);
  return (
    <View style={[styles.row, { backgroundColor: withOpacity(c.onMedia, 0.07) }]} testID="viewer-video-controls">
      {failed ? (
        <>
          <View style={{ flex: 1, paddingLeft: t.layout.field }} accessibilityRole="alert">
            <Copy size="label">Can’t play video</Copy>
          </View>
          <Action kind="text" testID="viewer-video-retry" disabled={!enabled} loading={pending} onPress={retry}>
            Retry
          </Action>
        </>
      ) : (
        <>
          <Action
            kind="text"
            testID="viewer-video-play"
            icon={playing ? Pause : Play}
            iconSize={t.icon.pin}
            label={playing ? 'Pause video' : end ? 'Replay video' : 'Play video'}
            disabled={!enabled}
            {...down}
          />
          <GestureDetector gesture={pan}>
            <View
              style={styles.touch}
              accessible
              testID="viewer-video-position"
              accessibilityRole="adjustable"
              accessibilityLabel="Playback position"
              accessibilityState={{ disabled: !duration || !enabled }}
              accessibilityValue={{
                min: 0,
                max: duration || 1,
                now,
                text: duration ? text + ' of ' + clockLabel(duration) : text,
              }}
              accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
              onAccessibilityAction={({ nativeEvent }) =>
                seek(now + (nativeEvent.actionName === 'increment' ? 0.25 : -0.25))
              }
              onLayout={({ nativeEvent: { layout } }) => measure(layout.width)}
            >
              <View style={[styles.rail, { backgroundColor: withOpacity(c.onMedia, 0.44) }]}>
                <View style={[styles.played, { width: length + t.icon.control / 2, backgroundColor: c.onMedia }]} />
              </View>
              <View style={[styles.thumb, { transform: [{ translateX: length }], backgroundColor: c.onMedia }]} />
            </View>
          </GestureDetector>
          <Copy size="label" numberOfLines={1} style={styles.time}>
            {text}
          </Copy>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: t.height.touch,
    paddingLeft: t.segments.edge,
    paddingRight: t.layout.field,
    flexDirection: 'row',
    alignItems: 'center',
    gap: t.layout.related,
    borderRadius: t.radius.pill,
  },
  touch: { flex: 1, minHeight: t.height.touch, justifyContent: 'center' },
  rail: { height: 3, borderRadius: t.radius.pill, overflow: 'hidden' },
  played: { height: '100%' },
  thumb: { position: 'absolute', width: t.icon.control, height: t.icon.control, borderRadius: t.radius.pill },
  time: { fontVariant: ['tabular-nums'], minWidth: t.height.small, textAlign: 'right' },
});

function trackGesture(enabled: boolean, move: (x: number, start: boolean) => void, finish: () => void) {
  return Gesture.Pan()
    .runOnJS(true)
    .minDistance(0)
    .maxPointers(1)
    .enabled(enabled)
    .onStart(({ x }) => move(x, true))
    .onUpdate(({ x }) => move(x, false))
    .onFinalize(finish);
}
