import { forwardRef, type ComponentProps } from 'react';
import type { View, ViewProps } from 'react-native';
import Animated from 'react-native-reanimated';
import { cssEasing } from './motion';
import type { EasingName } from './motion-rules';

/** The style values a `TransitionView` eases between; the transform keys are Moti's shorthands. */
export type TransitionStyle = Partial<
  Record<
    | 'opacity'
    | 'width'
    | 'height'
    | 'marginRight'
    | 'borderColor'
    | 'backgroundColor'
    | 'translateX'
    | 'translateY'
    | 'rotate'
    | 'scale',
    number | string
  >
>;

type AnimatedViewStyle = ComponentProps<typeof Animated.View>['style'];

const TRANSFORMS = new Set(['translateX', 'translateY', 'rotate', 'scale']);
/**
 * The token curves, built on first use; `standard` is `withTiming`'s own (in-out quad), the one a timing MotiView
 * eases on.
 */
const curves: Partial<Record<EasingName, ReturnType<typeof cssEasing>>> = {};
const curve = (name: EasingName) => (curves[name] ??= cssEasing(name));

/**
 * A view whose `animate` values ease to each new value over `transition.duration`, as a timing `MotiView`
 * without `from` does: it mounts at `animate`, and changes animate on the UI thread. It runs on Reanimated's
 * CSS transitions, so mounting one sets up no worklet or shared value; a page of buttons and node cards
 * mounts several hundred of them.
 */
export const TransitionView = forwardRef<
  View,
  ViewProps & {
    animate: TransitionStyle;
    /**
     * `easing`: `standard` (the default) for swaps in place, `enter` for arrivals and refills, `exit` for
     * departures. `delay` only for a batch's stagger (`staggerDelay`); never on an action.
     */
    transition: { type?: 'timing'; duration: number; easing?: EasingName; delay?: number };
  }
>(function TransitionView({ animate, transition, style, ...props }, ref) {
  const plain: Record<string, number | string> = {};
  const transform: Record<string, number | string>[] = [];
  for (const [key, value] of Object.entries(animate)) {
    if (value === undefined) continue;
    if (TRANSFORMS.has(key)) transform.push({ [key]: value });
    else plain[key] = value;
  }
  const properties = Object.keys(plain);
  if (transform.length) properties.push('transform');
  // The keys are checked by `TransitionStyle`; Reanimated's style type can't follow a built object.
  const motion = {
    ...plain,
    ...(transform.length ? { transform } : null),
    transitionProperty: properties,
    transitionDuration: transition.duration,
    transitionTimingFunction: curve(transition.easing ?? 'standard'),
    ...(transition.delay ? { transitionDelay: transition.delay } : null),
  } as AnimatedViewStyle;
  return <Animated.View ref={ref} {...props} style={[style as AnimatedViewStyle, motion]} />;
});
