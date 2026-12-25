import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { fieldEdge } from '@/components/ui/design-system/field-chrome';
import RNSlider from '@react-native-community/slider';
import { Minus, Plus } from '@/constants/icons';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref, type ReactNode } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useNumericDraft } from '../number-input/use-numeric-draft';
import { SheetAwareTextInput } from '../adaptive-sheet-components';
import { normalizeSliderValue, parseSliderDraft, sliderPrecision, sliderTrack } from './slider-value';
import { designTokens as t } from '@/constants/design-tokens';
import { TOUCH_GAP, TOUCH_TARGET } from '@/components/ui/design-system/touch';
import { haptics } from '@/utils/haptics';

/**
 * Props for the SmoothSlider component
 * @interface CustomSliderProps
 */
export interface NumberSliderHandle {
  /** Value to commit if a form is submitted while the numeric field still has focus. */
  readValue: () => number;
}
interface CustomSliderProps {
  inputKey?: string;
  ref?: Ref<NumberSliderHandle>;
  /** Current value of the slider (optional if defaultValue is provided) */
  value?: number;
  /** Initial value of the slider (used if value is not provided) */
  defaultValue?: number;
  /** Minimum value of the slider (default: 0) */
  minValue?: number;
  /** Maximum value of the slider (default: 100) */
  maxValue?: number;
  /** Step size for value changes (default: 1) */
  step?: number;
  /** Callback fired when the value changes */
  onChange?: (value: number) => void;
  /** Callback fired when the sliding gesture ends */
  onChangeEnd?: (value: number) => void;
  /** Whether to show the buttons (default: true) */
  showButtons?: boolean;
  /** Decimal places (auto-calculated from step by default) */
  decimalPlaces?: number;
  minimumReadoutWidth?: number;
  label?: string;
  heading?: ReactNode;
  lowerHint?: string;
  upperHint?: string;
}

// Optimize styles with animated components
const styles = {
  container: 'flex-row items-center',
  // Bare icon buttons rather than filled tiles. The sheet's slider is track
  // plus readout and nothing else; these stay because dragging alone is a
  // poor way to nudge a value by one on a touch screen, but they shouldn't
  // read as two objects floating either side of the track.
  button: {
    base: 'items-center justify-center rounded-md',
    disabled: 'opacity-disabled',
  },
  icon: 'text-content-tertiary',
  sliderContainer: 'flex-1',
} as const;

const sliderStyles = StyleSheet.create({
  slider: {
    flex: 1,
  },
});

/**
 * A smooth, animated slider component with haptic feedback
 */
export function NumberSlider({
  inputKey,
  ref,
  value: controlledValue,
  defaultValue = 0,
  minValue = 0,
  maxValue = 100,
  step = 1,
  onChange,
  onChangeEnd,
  showButtons = true,
  decimalPlaces,
  label,
  heading,
  lowerHint,
  upperHint,
  minimumReadoutWidth = heading ? t.slider.editingWidth : t.slider.readoutMinWidth,
}: CustomSliderProps) {
  const [draftValue, setLocalValue] = useState(() => {
    const initial = controlledValue ?? defaultValue ?? 0;
    return typeof initial === 'number' && !isNaN(initial) ? initial : 0;
  });

  const [editing, setEditing] = useState(false);
  const c = useDesign();
  const { fontScale } = useWindowDimensions();
  const calibrated = !heading && !!lowerHint && !!upperHint;
  const [dragging, setDragging] = useState(false);
  const localValue = dragging ? draftValue : (controlledValue ?? draftValue);

  const track = Platform.OS === 'ios' ? sliderTrack(minValue, maxValue, step, localValue) : null;
  const precision = useCallback(() => {
    return Math.min(12, Math.max(decimalPlaces ?? 0, sliderPrecision(step), sliderPrecision(minValue)));
  }, [decimalPlaces, step, minValue]);

  const normalize = useCallback(
    (value: number) => normalizeSliderValue(value, minValue, maxValue, step),
    [minValue, maxValue, step],
  );

  const formatValue = useCallback(
    (val: number) => {
      const num = typeof val === 'number' && !isNaN(val) ? val : 0;
      return heading ? String(Number(num.toFixed(precision()))) : num.toFixed(precision());
    },
    [precision, heading],
  );

  // Reserve the full range, including sign/decimals, rather than the current
  // digit count. Larger text and longer ranges can grow without clipping.
  const readoutCharacters = Math.max(formatValue(minValue).length, formatValue(maxValue).length);
  const readoutWidth =
    Math.max(minimumReadoutWidth, readoutCharacters * t.slider.readoutCharacterWidth + t.layout.related * 2) *
    fontScale;
  const readoutHeight = Math.max(
    heading || calibrated ? t.height.touch : t.height.control,
    (calibrated ? t.leading.title : t.leading.label) * fontScale + t.layout.related * 2,
  );

  // The value the last selection tick was for, so a drag ticks once per step it crosses.
  const tickedValue = useRef(localValue);
  useEffect(() => {
    if (!dragging) tickedValue.current = localValue;
  }, [dragging, localValue]);

  const draft = useNumericDraft({
    value: localValue,
    inputKey,
    // Only node fields auto-save. Settings reads its own draft on Save and can discard it.
    autoSave: inputKey !== undefined,
    parse: (text) => {
      const typed = parseSliderDraft(text);
      return typed === null ? null : normalize(typed);
    },
    commit: (next) => {
      if (controlledValue === undefined) setLocalValue(next);
      onChange?.(next);
      onChangeEnd?.(next);
    },
  });
  useImperativeHandle(ref, () => ({ readValue: () => draft.read() ?? localValue }));
  const commitInput = () => {
    draft.flush();
    setEditing(false);
  };

  const adjustValue = useCallback(
    (delta: number) => {
      const newValue = normalize((draft.read() ?? localValue) + delta);
      draft.cancel();
      if (newValue !== localValue) haptics.selection();
      setLocalValue(newValue);
      if (onChange) {
        onChange(newValue);
      }
      if (onChangeEnd) {
        onChangeEnd(newValue);
      }
    },
    [draft, localValue, normalize, onChange, onChangeEnd],
  );

  const handleChange = useCallback(
    (rawValue: number) => {
      const newValue = normalize(rawValue);
      // Crossing a step ticks; a fast drag merges its ticks (haptics.selection keeps one per motion.hapticGap).
      if (newValue !== tickedValue.current) haptics.selection();
      tickedValue.current = newValue;
      setLocalValue(newValue);
      if (onChange) {
        onChange(newValue);
      }
    },
    [normalize, onChange],
  );

  const handleComplete = useCallback(
    (rawValue: number) => {
      const newValue = normalize(rawValue);
      setLocalValue(newValue);
      setDragging(false);
      if (onChangeEnd) {
        onChangeEnd(newValue);
      }
    },
    [normalize, onChangeEnd],
  );

  const readout = (
    <View
      testID="slider-readout"
      style={{
        width: readoutWidth,
        height: Math.max(TOUCH_TARGET, readoutHeight),
        flexShrink: 0,
        justifyContent: 'center',
      }}
    >
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          height: readoutHeight,
          borderRadius: heading ? t.node.controlRadius : t.radius.control,
          backgroundColor: c.well,
          ...((!heading && !calibrated) || editing ? fieldEdge(c, { focused: editing }) : undefined),
        }}
      />
      <SheetAwareTextInput
        accessibilityLabel={label ?? 'Slider value'}
        testID="slider-value-input"
        value={draft.text ?? formatValue(localValue)}
        onFocus={() => setEditing(true)}
        onChangeText={draft.change}
        onBlur={commitInput}
        onSubmitEditing={commitInput}
        selectTextOnFocus
        keyboardType={minValue < 0 ? 'numbers-and-punctuation' : precision() > 0 ? 'decimal-pad' : 'number-pad'}
        returnKeyType="done"
        style={{
          width: '100%',
          height: '100%',
          color: c.ink,
          fontFamily: t.font.medium,
          fontSize: calibrated ? t.type.title : heading ? t.node.controlText.fontSize : t.type.label,
          fontVariant: ['tabular-nums'],
          textAlign: 'center',
          paddingVertical: 0,
          paddingHorizontal: t.layout.related,
        }}
      />
    </View>
  );
  return (
    <View className="w-full">
      {calibrated && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
          <Copy size="metadata" muted style={{ flex: 1 }}>
            {lowerHint}
          </Copy>
          {readout}
          <Copy size="metadata" muted style={{ flex: 1, textAlign: 'right' }}>
            {upperHint}
          </Copy>
        </View>
      )}
      {heading && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
          {heading}
          {readout}
        </View>
      )}
      {/* Distinct targets (−, the track, +, the value) keep the touch gap between them (design.md §1.6). */}
      <View className={styles.container} style={{ gap: TOUCH_GAP }}>
        {showButtons && (
          <Action
            kind="text"
            icon={Minus}
            label="Decrease slider"
            disabled={localValue <= minValue}
            onPress={() => adjustValue(-step)}
          />
        )}

        <View className={styles.sliderContainer}>
          <RNSlider
            style={[sliderStyles.slider, { height: t.height.touch }]}
            value={track?.value ?? localValue}
            minimumValue={track ? 0 : minValue}
            maximumValue={track ? 1 : maxValue}
            step={track?.step ?? step}
            accessibilityValue={{ text: formatValue(localValue) }}
            onSlidingStart={() => {
              draft.cancel();
              setDragging(true);
            }}
            onValueChange={(raw) => handleChange(track ? track.read(raw) : raw)}
            onSlidingComplete={(raw) => handleComplete(track ? track.read(raw) : raw)}
            accessibilityLabel={label}
            minimumTrackTintColor={heading || calibrated ? c.ink : c.tint}
            maximumTrackTintColor={heading || calibrated ? c.line : c.boundary}
            thumbTintColor={calibrated ? c.ink : heading ? undefined : c.tint}
          />
        </View>

        {showButtons && (
          <Action
            kind="text"
            icon={Plus}
            label="Increase slider"
            disabled={localValue >= maxValue}
            onPress={() => adjustValue(step)}
          />
        )}

        {!heading && !(lowerHint && upperHint) && readout}
      </View>
    </View>
  );
}
