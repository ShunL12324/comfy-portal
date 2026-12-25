import { useLayoutEffect, useRef } from 'react';
import type { ColorValue } from 'react-native';
import { Path } from 'react-native-svg';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedProps,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnUI } from 'react-native-worklets';
import { useMotionReduced } from '@/components/ui/design-system/use-motion-reduced';
import { drawingFor, nextCue, splitFrame, type IconInputs, type MotionName, type Cue } from './cues';
import { pathAt, scalarAt, type Plate } from './tracks';

const AnimatedPath = Animated.createAnimatedComponent(Path);

function seek(frame: SharedValue<number>, cue: Cue, rate: number) {
  'worklet';
  cancelAnimation(frame);
  if (cue.snap) {
    frame.set(cue.target);
    return;
  }
  // Interrupted motions reverse from the actual drawing on the UI thread.
  // Rewind only at a completed endpoint, never during the previous pass.
  const current = frame.get();
  const from = current === cue.target && cue.repeatFrom !== undefined ? cue.repeatFrom : current;
  if (from !== current) frame.set(from);
  if (from === cue.target) return;
  frame.set(
    withTiming(cue.target, {
      duration: (Math.abs(cue.target - from) * 1000) / rate,
      easing: Easing.linear,
      reduceMotion: ReduceMotion.Never,
    }),
  );
}

type AnimatedProps = { frame: { get(): number }; plate: Plate; ink: ColorValue };
function MovingPlate({ frame, plate, ink }: AnimatedProps) {
  const { width, path, opacity } = plate;
  const props = useAnimatedProps(() => {
    const value = frame.get();
    return {
      ...(typeof path === 'string' ? {} : { d: pathAt(path, value) }),
      ...(typeof opacity === 'number' ? {} : { opacity: scalarAt(opacity, value) }),
    };
  }, [frame, path, opacity]);
  return (
    <AnimatedPath
      d={typeof path === 'string' ? path : undefined}
      opacity={typeof opacity === 'number' ? opacity : undefined}
      strokeWidth={width}
      animatedProps={props}
      {...(width === 0 ? { fill: ink, stroke: 'none' } : { fill: 'none', stroke: ink })}
    />
  );
}

export function AnimatedPlates({ name, input, ink }: { name: MotionName; input: IconInputs; ink: ColorValue }) {
  const reduced = useMotionReduced();
  const { plates, rate } = drawingFor(name);
  const { split, mode, count, active, eventKey, pressed } = input;
  const initial = nextCue(name, input, reduced);
  const cursor = useRef(initial);
  const progress = useSharedValue(initial.target);

  useLayoutEffect(() => {
    const previous = cursor.current;
    const cue = nextCue(name, { split, mode, count, active, eventKey, pressed }, reduced, previous);
    cursor.current = cue;
    if (cue.target !== previous.target || cue.repeatFrom !== undefined || reduced) {
      scheduleOnUI(seek, progress, cue, rate);
    }
  }, [name, rate, reduced, split, mode, count, active, eventKey, pressed, progress]);

  const display = useDerivedValue(() => {
    if (name !== 'compare' || split == null) return progress.get();
    return splitFrame(typeof split === 'number' ? split : split.get());
  }, [name, progress, split]);

  return (
    <>
      {plates.map((plate) => {
        const { width, path, opacity } = plate;
        if (typeof path === 'string' && typeof opacity === 'number') {
          return (
            <Path
              key={plate.name}
              d={path}
              opacity={opacity}
              strokeWidth={width}
              {...(width === 0 ? { fill: ink, stroke: 'none' } : { fill: 'none', stroke: ink })}
            />
          );
        }
        return <MovingPlate key={plate.name} frame={display} plate={plate} ink={ink} />;
      })}
    </>
  );
}
