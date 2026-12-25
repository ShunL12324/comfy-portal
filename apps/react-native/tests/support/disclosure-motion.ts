import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { act, type ReactTestInstance } from 'react-test-renderer';

// Let a layout arrive before the first animation frame, or reverse at any point.
// Read styles on demand, as Reanimated does without a new React render.
const animations = new Set<(fraction: number) => void>();
export function advance(fraction: number) {
  for (const tick of animations) tick(fraction);
  if (fraction === 1) animations.clear();
}

export default { View };
export const ReduceMotion = { Always: 'always', Never: 'never' };
export const Easing = { bezier: () => (x: number) => x };
export const cubicBezier = () => 'ease';
export const useReducedMotion = () => false;
export const useAnimatedStyle = (read: () => object) => ({ read });
export const withTiming = jest.fn((target: number) => ({ target }));

export function useSharedValue(initial: number) {
  return useState(() => {
    let value = initial;
    let start = value;
    let target = value;
    const tick = (fraction: number) => {
      value = start + (target - start) * fraction;
    };
    return {
      get: () => value,
      set: (next: number | { target: number }) => {
        animations.delete(tick);
        if (typeof next === 'number') value = next;
        else {
          start = value;
          target = next.target;
          animations.add(tick);
        }
      },
    };
  })[0];
}

export function disclosure(section: ReactTestInstance) {
  const [frame, body, measure] = section.findAllByType(View);
  const style = (part: ReactTestInstance) => {
    const flat = StyleSheet.flatten(part.props.style);
    return { ...flat, ...flat.read() };
  };
  return {
    layout: (height: number) => act(() => measure.props.onLayout({ nativeEvent: { layout: { height } } })),
    height: () => style(frame).height,
    body: () => style(body),
    frame,
  };
}
