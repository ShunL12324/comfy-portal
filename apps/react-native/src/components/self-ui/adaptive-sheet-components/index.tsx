import { useSheetInputFocus } from '@/components/ui/design-system/use-sheet-input';
import { useIsInBottomSheet } from '@/context/bottom-sheet-context';
import {
  BottomSheetScrollView,
  BottomSheetTextInput,
  BottomSheetFlatList,
  useBottomSheetInternal,
  type BottomSheetScrollableProps,
} from '@gorhom/bottom-sheet';
import React, { forwardRef } from 'react';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import {
  Platform,
  FlatList,
  FlatListProps,
  ScrollView,
  ScrollViewProps,
  TextInput,
  TextInputProps,
} from 'react-native';
import { KeyboardAwareScrollView, KeyboardAwareScrollViewProps } from 'react-native-keyboard-controller';
import BottomSheetKeyboardAwareScrollView from '../bottom-sheet-keyboard-aware-scroll-view';
import { cssInterop } from 'nativewind';
import { inputTypography } from '@/components/ui/design-system/typography';
import { useDesign } from '@/components/ui/design-system/design-context';

/**
 * Adaptive components that automatically switch between @gorhom/bottom-sheet
 * variants and plain React Native equivalents based on BottomSheetContext.
 *
 * ALWAYS use these instead of importing from @gorhom/bottom-sheet directly
 * in feature / page code. This ensures iPad split-layout (no BottomSheet)
 * and phone BottomSheet layout both work without per-call-site branching.
 */

export const AdaptiveTextInput = forwardRef<TextInput, TextInputProps>((props, ref) => {
  const colors = useDesign();
  const onFocus = useSheetInputFocus(props.onFocus);
  const isInSheet = useIsInBottomSheet();
  // RN Web has no TextInput.State.currentlyFocusedInput used by Gorhom.
  const Component = isInSheet && Platform.OS !== 'web' ? BottomSheetTextInput : TextInput;
  // ref type differs between BottomSheetTextInput and TextInput — cast required
  return (
    <Component
      ref={ref as any}
      selectionColor={Platform.OS === 'web' ? colors.tintSurface : colors.tint}
      cursorColor={colors.tint}
      {...props}
      onFocus={onFocus}
      style={inputTypography(props.style, props.multiline)}
    />
  );
});
AdaptiveTextInput.displayName = 'AdaptiveTextInput';
cssInterop(AdaptiveTextInput, { className: 'style' });

/** Gluestack inputs can render on a page or in any Gorhom sheet without caller flags. */
export const SheetAwareTextInput = forwardRef<TextInput, TextInputProps>((props, ref) => {
  const colors = useDesign();
  const onFocus = useSheetInputFocus(props.onFocus);
  const sheet = useBottomSheetInternal(true);
  const Component = sheet && Platform.OS !== 'web' ? BottomSheetTextInput : TextInput;
  return (
    <Component
      ref={ref as any}
      selectionColor={Platform.OS === 'web' ? colors.tintSurface : colors.tint}
      cursorColor={colors.tint}
      {...props}
      onFocus={onFocus}
      style={inputTypography(props.style, props.multiline)}
    />
  );
});
SheetAwareTextInput.displayName = 'SheetAwareTextInput';
cssInterop(SheetAwareTextInput, { className: 'style' });

type AdaptiveScrollViewProps = ScrollViewProps & Pick<BottomSheetScrollableProps, 'enableFooterMarginAdjustment'>;
export const AdaptiveScrollView = forwardRef<ScrollView, AdaptiveScrollViewProps>((props, ref) => {
  const isInSheet = useIsInBottomSheet();
  const { enableFooterMarginAdjustment, ...scrollProps } = props;
  if (isInSheet) {
    // ref type differs between BottomSheetScrollView and ScrollView — cast required
    return (
      <BottomSheetScrollView
        ref={ref as any}
        {...(scrollProps as any)}
        enableFooterMarginAdjustment={enableFooterMarginAdjustment}
      />
    );
  }
  return <ScrollView ref={ref} {...scrollProps} />;
});
AdaptiveScrollView.displayName = 'AdaptiveScrollView';

/** How far a sheet's bottom sits below the window at `position`: the content is as tall as the highest detent. */
export function belowWindow(position: number, highestDetentPosition: number | undefined): number {
  'worklet';
  if (highestDetentPosition === undefined) return 0;
  return Math.max(0, position - highestDetentPosition);
}

/**
 * The last child of a scroll view in a sheet with detents (the Run panel). Gorhom sizes the content to the
 * highest detent and moves the sheet, so at a lower detent its end lies below the window; this spacer grows by
 * that much, so the last row (or the reply above the composer) can always scroll into view. Nothing outside
 * a sheet.
 */
export function SheetDetentSpacer() {
  const sheet = useBottomSheetInternal(true);
  if (!sheet) return null;
  return <DetentSpacer position={sheet.animatedPosition} detents={sheet.animatedDetentsState} />;
}

function DetentSpacer({
  position,
  detents,
}: {
  position: SharedValue<number>;
  detents: SharedValue<{ highestDetentPosition?: number }>;
}) {
  const style = useAnimatedStyle(() => ({
    height: belowWindow(position.get(), detents.get().highestDetentPosition),
  }));
  return <Animated.View pointerEvents="none" style={style} />;
}

/**
 * Keyboard-aware scroll view that works in both BottomSheet and plain contexts.
 * In BottomSheet: uses BottomSheetKeyboardAwareScrollView (gorhom-compatible wrapper)
 * Outside BottomSheet: uses plain KeyboardAwareScrollView
 */
export const AdaptiveKeyboardAwareScrollView = forwardRef<ScrollView, KeyboardAwareScrollViewProps>((props, ref) => {
  const isInSheet = useIsInBottomSheet();
  if (isInSheet) {
    return <BottomSheetKeyboardAwareScrollView ref={ref as any} {...(props as any)} />;
  }
  return <KeyboardAwareScrollView ref={ref as any} {...props} />;
});
AdaptiveKeyboardAwareScrollView.displayName = 'AdaptiveKeyboardAwareScrollView';

export const AdaptiveFlatList = forwardRef<FlatList, FlatListProps<any>>((props, ref) => {
  const isInSheet = useIsInBottomSheet();
  if (isInSheet) {
    return <BottomSheetFlatList ref={ref as any} {...(props as any)} />;
  }
  return <FlatList ref={ref as any} {...props} />;
});
AdaptiveFlatList.displayName = 'AdaptiveFlatList';
