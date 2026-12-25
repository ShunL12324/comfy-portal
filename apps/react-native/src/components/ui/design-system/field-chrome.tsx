import React, { createContext, useContext } from 'react';
import { View } from 'react-native';
import { ChevronDown } from '@/constants/icons';
import { designTokens as t, iconStroke, type DesignColors } from '@/constants/design-tokens';

/**
 * The recessed fill identifies the field. Reserve the focus and error edge at
 * rest so typing and validation never resize the control.
 */
export const FIELD_EDGE = 1;

export interface FieldState {
  focused?: boolean;
  invalid?: boolean;
}

export function fieldEdge(c: DesignColors, { focused, invalid }: FieldState = {}) {
  return { borderWidth: FIELD_EDGE, borderColor: invalid ? c.danger : focused ? c.ink : 'transparent' };
}

/** Lets a wrapper (Input, Textarea) hear its inner text input's focus, to colour its edge. */
const FieldFocusContext = createContext<((focused: boolean) => void) | null>(null);
export const FieldFocusProvider = FieldFocusContext.Provider;

/** Wraps a text input's onFocus/onBlur so the enclosing field's edge follows its focus. */
export function useFieldFocusHandlers<E>(onFocus?: (event: E) => void, onBlur?: (event: E) => void) {
  const report = useContext(FieldFocusContext);
  if (!report) return { onFocus, onBlur };
  return {
    onFocus: (event: E) => {
      report(true);
      onFocus?.(event);
    },
    onBlur: (event: E) => {
      report(false);
      onBlur?.(event);
    },
  };
}

/**
 * The visible box of a compact (node editor) field: a `control`-high well with its edge, centred in a
 * `touch`-high row so the hit area stays 44 points.
 */
export function FieldWell({ c, ...state }: FieldState & { c: DesignColors }) {
  const inset = (t.height.touch - t.height.control) / 2;
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: inset,
        bottom: inset,
        left: 0,
        right: 0,
        borderRadius: t.radius.control,
        backgroundColor: c.well,
        ...fieldEdge(c, state),
      }}
    />
  );
}

/** A 1-point divider inside a field: before a dropdown's chevron, around a stepper's − and +. */
export function FieldDivider({ c, height }: { c: DesignColors; height: number }) {
  return <View pointerEvents="none" style={{ width: FIELD_EDGE, height, backgroundColor: c.line }} />;
}

/** Inner height of a divider: the control less a related gap above and below. */
export const fieldDividerHeight = t.height.control - t.layout.related * 2;

/** A dropdown's trailing affordance: a divider, then an ink chevron. */
export function DropdownChevron({ c }: { c: DesignColors }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
      <FieldDivider c={c} height={fieldDividerHeight} />
      <ChevronDown size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} color={c.ink} />
    </View>
  );
}
