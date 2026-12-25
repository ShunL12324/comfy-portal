import { Action, useDesign } from '@/components/ui/design-system/primitives';
import { Input, InputField } from '@/components/ui/input';
import { View } from '@/components/ui/view';
import { Minus, Plus } from '@/constants/icons';
import { useImperativeHandle, useState, type Ref } from 'react';
import { useNumericDraft } from './use-numeric-draft';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { useCompactControls } from '@/components/ui/design-system/control-density';
import {
  FIELD_EDGE,
  FieldDivider,
  FieldWell,
  fieldDividerHeight,
  fieldEdge,
} from '@/components/ui/design-system/field-chrome';
import { TOUCH_GAP } from '@/components/ui/design-system/touch';
import { usePressFeedback } from '@/components/ui/design-system/press-feedback';
import { TransitionView } from '@/components/ui/design-system/transition-view';
import { Pressable, useWindowDimensions } from 'react-native';
import { haptics } from '@/utils/haptics';
import type { DesignColors } from '@/constants/design-tokens';
export type NumberInputHandle = { read: () => number; cancel: () => void };
interface NumberInputProps {
  ref?: Ref<NumberInputHandle>;
  inputKey?: string;
  label?: string;
  autoSave?: boolean;
  value?: number;
  defaultValue?: number;
  minValue?: number;
  maxValue?: number;
  step?: number;
  onChange?: (value: number) => void;
  className?: string;
  decimalPlaces?: number;
  /** A single recessed stepper or a labelled input in a pair. */
  layout?: 'field' | 'inline' | 'paired';
}
export function NumberInput({
  ref,
  inputKey,
  label,
  autoSave,
  value,
  defaultValue = 0,
  minValue = -Infinity,
  maxValue = Infinity,
  step = 1,
  onChange,
  className,
  decimalPlaces = 0,
  layout = 'field',
}: NumberInputProps) {
  const c = useDesign();
  const { width, fontScale } = useWindowDimensions();
  const compact = useCompactControls();
  const [committed, setCommitted] = useState(value ?? defaultValue);
  const [focused, setFocused] = useState(false);
  const base = value ?? committed;
  const normalize = (next: number) => Number(Math.min(maxValue, Math.max(minValue, next)).toFixed(decimalPlaces));
  const commit = (next: number) => {
    if (value === undefined) setCommitted(next);
    onChange?.(next);
  };
  const draft = useNumericDraft({
    value: base,
    inputKey,
    autoSave,
    parse: (text) => (text && Number.isFinite(Number(text)) ? normalize(Number(text)) : null),
    commit,
  });
  useImperativeHandle(ref, () => ({ read: () => draft.read() ?? base, cancel: draft.cancel }), [base, draft]);
  const displayed = draft.text ?? (compact ? String(Number(base.toFixed(decimalPlaces))) : base.toFixed(decimalPlaces));
  const numeric = draft.text && Number.isFinite(Number(draft.text)) ? Number(draft.text) : base;
  const stepBy = (delta: number) => {
    const before = draft.read() ?? base;
    const next = normalize(before + delta);
    draft.cancel();
    commit(next);
    if (next !== normalize(before)) haptics.selection();
  };
  const field = (
    <InputField
      accessibilityLabel={label ?? 'Numeric value'}
      keyboardType="numbers-and-punctuation"
      value={displayed}
      onChangeText={(text) => {
        const raw = text.replace(',', '.');
        if (/^-?\d*\.?\d*$/.test(raw)) draft.change(raw);
      }}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        draft.flush();
        setFocused(false);
      }}
      onSubmitEditing={draft.flush}
      style={{
        // A style, not the prop: RN Web ignores TextInput's textAlign prop.
        textAlign: layout === 'paired' ? 'left' : 'center',
        fontVariant: ['tabular-nums'],
        fontSize: t.type.body,
        fontFamily: layout === 'paired' ? t.font.sans : t.font.medium,
        paddingHorizontal: layout === 'paired' ? t.node.inset : t.layout.label,
        paddingVertical: 0,
        includeFontPadding: false,
        color: c.ink,
      }}
    />
  );
  const height = Math.max(t.height.touch, Math.ceil(t.type.body * fontScale * 1.55));
  const paired = layout === 'paired';
  if (layout === 'inline' || paired) {
    const across = width < t.navigation.compactWidth ? t.node.narrowControlWidth : t.node.controlWidth;
    return (
      <View
        className={className}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: paired ? t.node.pairedHeight : height,
          borderRadius: paired ? t.radius.control : t.node.controlRadius,
          backgroundColor: c.well,
          width: paired || fontScale > 1.25 ? '100%' : across,
          ...(focused ? { ...fieldEdge(c, { focused }) } : null),
        }}
      >
        {!paired && (
          <StepTile side="decrease" label={label} disabled={numeric <= minValue} onPress={() => stepBy(-step)} />
        )}
        <Input
          chrome={false}
          variant="outline"
          style={{
            flex: 1,
            minWidth: 0,
            height: paired ? Math.max(t.node.pairedHeight, height) : height,
            borderWidth: 0,
            backgroundColor: 'transparent',
          }}
        >
          {field}
        </Input>
        {!paired && (
          <StepTile side="increase" label={label} disabled={numeric >= maxValue} onPress={() => stepBy(step)} />
        )}
      </View>
    );
  }
  return (
    <View
      className={className}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: t.radius.control,
        backgroundColor: compact ? 'transparent' : c.well,
        minHeight: t.height.touch,
        ...(compact ? null : fieldEdge(c, { focused })),
      }}
    >
      {compact && <FieldWell c={c} focused={focused} />}
      <View style={{ flex: 1, minWidth: t.height.touch }}>
        <Action
          fill
          kind="text"
          icon={Minus}
          label="Decrease value"
          disabled={numeric <= minValue}
          onPress={() => stepBy(-step)}
        />
      </View>
      <StepperDivider c={c} />
      <Input
        chrome={false}
        variant="outline"
        style={{ flex: 2, minWidth: 64, height: t.height.touch, borderWidth: 0, backgroundColor: 'transparent' }}
      >
        {field}
      </Input>
      <StepperDivider c={c} />
      <View style={{ flex: 1, minWidth: t.height.touch }}>
        <Action
          fill
          kind="text"
          icon={Plus}
          label="Increase value"
          disabled={numeric >= maxValue}
          onPress={() => stepBy(step)}
        />
      </View>
    </View>
  );
}

/** The rule between − / value / +, with half the touch gap on each side: the three targets stay 8 apart. */
function StepperDivider({ c }: { c: DesignColors }) {
  return (
    <View style={{ marginHorizontal: (TOUCH_GAP - FIELD_EDGE) / 2 }}>
      <FieldDivider c={c} height={fieldDividerHeight} />
    </View>
  );
}

function StepTile({
  side,
  label,
  disabled,
  onPress,
}: {
  side: 'decrease' | 'increase';
  label?: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const c = useDesign();
  const press = usePressFeedback();
  const Glyph = side === 'decrease' ? Minus : Plus;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={(side === 'decrease' ? 'Decrease ' : 'Increase ') + (label ?? 'value')}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={{
        width: t.height.touch,
        height: t.height.touch,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? t.opacity.disabled : 1,
      }}
    >
      <View
        pointerEvents="none"
        style={{
          width: t.height.touch,
          height: t.height.touch,
          borderRadius: t.node.controlRadius,
          alignItems: 'center',
          justifyContent: 'center',
          overflow: 'hidden',
        }}
      >
        {/* The press shows around the finger: an ink wash over the tile, under the glyph. */}
        {press.touched ? (
          <TransitionView
            pointerEvents="none"
            animate={press.wash}
            transition={press.transition}
            style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, backgroundColor: c.ink }}
          />
        ) : null}
        <Glyph size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.ink} />
      </View>
    </Pressable>
  );
}
