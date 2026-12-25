import { cssInterop } from 'nativewind';
import { Pressable, StyleSheet, View } from 'react-native';
import { act, type ReactTestInstance } from 'react-test-renderer';

// NativeWind skips its built-in mappings under Jest. Register the same one
// as the app so that we inspect the style that reaches RN's responder view.
cssInterop(Pressable, { className: 'style' });

export function nativePress(button: ReactTestInstance) {
  const target = button.findByType(View);
  const touch = {
    persist: () => {},
    currentTarget: {
      // The Harbour row centred at screen y=474 on a 402-point viewport.
      measure: (record: (...layout: number[]) => void) => record(0, 0, 354, 64, 24, 442),
    },
    nativeEvent: { pageX: 144, pageY: 474 },
  };
  return {
    style: () => StyleSheet.flatten(target.props.style),
    down: () => {
      expect(target.props.onStartShouldSetResponder()).toBe(true);
      act(() => target.props.onResponderGrant(touch));
    },
    up: () => act(() => target.props.onResponderRelease(touch)),
    moveOutside: () =>
      act(() => target.props.onResponderMove({ ...touch, nativeEvent: { ...touch.nativeEvent, pageY: 600 } })),
    cancel: () => act(() => target.props.onResponderTerminate(touch)),
  };
}
