import React, { useLayoutEffect, useRef, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { ChevronRight } from '@/constants/icons';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { easing } from './motion';
import { chevronRotation, duration } from './motion-rules';
import { TransitionView } from './transition-view';
import { useDesign } from './primitives';
import { useMotionReduced } from './use-motion-reduced';

/**
 * A section that opens in place: its height runs from 0 to
 * the content's measured height over `motion.base` (enter on opening, exit on closing), the text fades over
 * `motion.fast`, and a reversal mid-way continues from where it is. Closed content takes no touch and is hidden
 * from assistive tech; the heading above it stays where it is. Reduce Motion makes it instant.
 *
 *   <Pressable onPress={toggle}><Copy>Advanced</Copy><DisclosureChevron open={open} /></Pressable>
 *   <Collapsible open={open}>…</Collapsible>
 */
export function Collapsible({ open, children, testID }: React.PropsWithChildren<{ open: boolean; testID?: string }>) {
  // A section that has never been open costs nothing: no shared values, no animated styles, no content. It is set up
  // on its first opening (from closed, so that opening animates) and kept from then on.
  const [startedOpen] = useState(open);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  if (!mounted) return <View testID={testID} style={{ height: 0, overflow: 'hidden' }} />;
  return (
    <CollapsibleBody open={open} startedOpen={startedOpen} testID={testID}>
      {children}
    </CollapsibleBody>
  );
}

function CollapsibleBody({
  open,
  startedOpen,
  children,
  testID,
}: React.PropsWithChildren<{ open: boolean; startedOpen: boolean; testID?: string }>) {
  const reduced = useMotionReduced();
  // The first layout of a restored open section uses its natural height. Keep that height
  // on the frame when taking the body out of flow, even if the UI worklet hasn't run yet.
  const [firstHeight, setFirstHeight] = useState<number>();
  const measured = useSharedValue(-1);
  const progress = useSharedValue(startedOpen ? 1 : 0);
  const fade = useSharedValue(startedOpen ? 1 : 0);

  const previousOpen = useRef(startedOpen);
  useLayoutEffect(() => {
    const changed = previousOpen.current !== open;
    previousOpen.current = open;
    const target = open ? 1 : 0;
    if (reduced) {
      // Stop both channels immediately, including a change while halfway open.
      progress.set(target);
      fade.set(target);
    } else if (changed) {
      // The live setting above supersedes Reanimated's snapshot taken at startup.
      const curve = easing(open ? 'enter' : 'exit');
      progress.set(withTiming(target, { duration: t.motion.base, easing: curve, reduceMotion: ReduceMotion.Never }));
      fade.set(withTiming(target, { duration: t.motion.fast, easing: curve, reduceMotion: ReduceMotion.Never }));
    }
  }, [open, reduced, progress, fade]);

  const natural = startedOpen && firstHeight === undefined;
  const frame = useAnimatedStyle(() => {
    const height = measured.get();
    if (height < 0) return {};
    return { height: height * progress.get() };
  });
  const content = useAnimatedStyle(() => ({ opacity: fade.get() }));
  const onLayout = (event: LayoutChangeEvent) => {
    const { height } = event.nativeEvent.layout;
    measured.set(height);
    if (natural) setFirstHeight(height);
  };

  return (
    <Animated.View
      testID={testID}
      pointerEvents={open ? 'auto' : 'none'}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      style={[{ overflow: 'hidden', height: startedOpen ? firstHeight : 0 }, frame]}
    >
      {/* Yoga can give in-flow descendants a height of zero inside a closed frame.
          Keep measuring at full width independently of the animated height, including
          while closed, so a second layout never replaces a real measurement with zero. */}
      <Animated.View style={[content, natural ? null : MEASURING]}>
        <View onLayout={onLayout}>{children}</View>
      </Animated.View>
    </Animated.View>
  );
}

const MEASURING = { position: 'absolute', top: 0, left: 0, right: 0 } as const;

/** The heading's chevron: 90° open, 0 closed, turning over `motion.fast`. */
export function DisclosureChevron({ open }: { open: boolean }) {
  const c = useDesign();
  const reduced = useMotionReduced();
  return (
    <TransitionView
      animate={{ rotate: chevronRotation(open) }}
      transition={{ duration: duration('fast', reduced), easing: open ? 'enter' : 'exit' }}
    >
      <ChevronRight size={t.icon.small} strokeWidth={iconStroke(t.icon.small)} color={c.muted} />
    </TransitionView>
  );
}
