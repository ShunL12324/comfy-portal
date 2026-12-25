import { Row, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { useMotionReduced } from '@/components/ui/design-system/interaction-motion';
import { designTokens as t } from '@/constants/design-tokens';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, View } from 'react-native';

const numbers = { fontVariant: ['tabular-nums' as const] };

/** An unfilled, travelling reflection means the server has not reported a
 * fraction. While paused or reduced it stays unfilled, never a guessed %. */
function WaitingTrack() {
  const c = useDesign();
  const reduced = useMotionReduced();
  const [shift] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (reduced) return;
    const travel = Animated.loop(
      Animated.timing(shift, {
        toValue: 1,
        duration: t.motion.awaitTurn,
        easing: Easing.linear,
        isInteraction: false,
        useNativeDriver: true,
      }),
    );
    travel.start();
    return () => {
      travel.stop();
      shift.setValue(0);
    };
  }, [reduced, shift]);
  return (
    <View testID="task-waiting" style={{ height: t.print.taskTrack, backgroundColor: c.line, overflow: 'hidden' }}>
      {!reduced && (
        <Animated.View
          style={{
            width: '32%',
            height: '100%',
            transform: [{ translateX: shift.interpolate({ inputRange: [0, 1], outputRange: ['-100%', '315%'] }) }],
          }}
        >
          <LinearGradient
            style={{ flex: 1 }}
            colors={['transparent', c.muted, 'transparent']}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
          />
        </Animated.View>
      )}
    </View>
  );
}

export function TaskLine({
  title,
  node,
  job,
  metric,
  children,
}: {
  title: string;
  node?: string;
  job?: string;
  metric?: string;
  children?: ReactNode;
}) {
  return (
    <View
      style={{
        minHeight: t.height.action,
        justifyContent: 'center',
        gap: t.layout.related,
        paddingBottom: t.layout.rowY,
      }}
    >
      <Row style={{ gap: t.print.taskGap, flexWrap: 'wrap' }}>
        <Copy size="label" style={{ fontFamily: t.font.medium, letterSpacing: -0.26, maxWidth: '100%' }}>
          {title}
        </Copy>
        {!!node && (
          <Copy size="label" muted numberOfLines={1} style={{ flexBasis: 0, flexGrow: 1, minWidth: 0 }}>
            {node}
          </Copy>
        )}
        {!!job && (
          <Copy muted size="metadata" style={numbers} numberOfLines={1}>
            {job.replace(/^Job /, '#')}
          </Copy>
        )}
        {!!metric && (
          <Copy size="label" style={[numbers, { marginStart: 'auto' }]}>
            {metric}
          </Copy>
        )}
      </Row>
      {children ?? <WaitingTrack />}
    </View>
  );
}
