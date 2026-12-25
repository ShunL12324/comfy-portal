import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { Copy, FieldLabel, useDesign } from '@/components/ui/design-system/primitives';
import { fieldEdge } from '@/components/ui/design-system/field-chrome';
import { Eye, EyeOff } from '@/constants/icons';
import React, { useState } from 'react';
import { StyleSheet, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { AdaptiveTextInput } from '../adaptive-sheet-components';
import { PressSurface } from '@/components/ui/design-system/press-surface';

interface BottomSheetFormInputProps extends TextInputProps {
  title?: string;
  trailing?: React.ReactNode;
  error?: string;
  containerStyle?: ViewStyle;
  inputContainerStyle?: ViewStyle;
  inputStyle?: TextStyle;
  errorStyle?: TextStyle;
}

export const BottomSheetFormInput: React.FC<BottomSheetFormInputProps> = ({
  title,
  trailing,
  error,
  containerStyle,
  inputContainerStyle,
  inputStyle,
  errorStyle,
  placeholder,
  secureTextEntry,
  ...restProps
}) => {
  const c = useDesign();
  const [focused, setFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const inputBackgroundColor = c.well;
  const inputTextColor = c.ink;
  const placeholderTextColor = c.muted;
  const errorTextColor = c.danger;
  const iconColor = c.secondary;
  const isPasswordInput = secureTextEntry === true;
  const inline = isPasswordInput || !!trailing;

  return (
    <View style={[styles.container, containerStyle]}>
      {title ? (
        <View style={styles.title}>
          <FieldLabel>{title}</FieldLabel>
        </View>
      ) : null}

      <View
        style={[
          styles.inputContainer,
          inline && { flexDirection: 'row', alignItems: 'center', gap: t.layout.related },
          {
            backgroundColor: inputBackgroundColor,
            ...fieldEdge(c, { focused, invalid: !!error }),
          },
          inputContainerStyle,
        ]}
      >
        <AdaptiveTextInput
          style={[styles.input, { color: inputTextColor }, inline && { flex: 1, minWidth: 0 }, inputStyle]}
          placeholder={placeholder}
          placeholderTextColor={placeholderTextColor}
          secureTextEntry={isPasswordInput && !showPassword}
          accessibilityLabel={restProps.accessibilityLabel ?? placeholder ?? title}
          {...restProps}
          onFocus={(event) => {
            setFocused(true);
            restProps.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            restProps.onBlur?.(event);
          }}
        />

        {trailing ??
          (isPasswordInput ? (
            <PressSurface
              accessibilityRole="button"
              accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              feedback="wash"
              radius={t.radius.pill}
              outerStyle={styles.eyeIcon}
              style={styles.eyeTarget}
              onPress={() => setShowPassword(!showPassword)}
            >
              {showPassword ? (
                <EyeOff strokeWidth={iconStroke(t.icon.medium)} size={t.icon.medium} color={iconColor} />
              ) : (
                <Eye strokeWidth={iconStroke(t.icon.medium)} size={t.icon.medium} color={iconColor} />
              )}
            </PressSurface>
          ) : null)}
      </View>

      {error ? (
        <Copy size="label" style={[styles.error, { color: errorTextColor }, errorStyle]}>
          {error}
        </Copy>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 0,
  },
  title: {
    marginBottom: t.layout.label,
  },
  inputContainer: {
    borderRadius: t.radius.control,
    overflow: 'hidden',
    position: 'relative',
  },
  input: {
    // The editable surface itself reaches the touch minimum; the outline sits outside it.
    height: t.height.field,
    fontFamily: t.font.sans,
    textAlignVertical: 'center',
    paddingVertical: 0,
    includeFontPadding: false,
    paddingHorizontal: t.layout.field,
    fontSize: t.type.body,
  },
  error: {
    marginTop: t.layout.label,
  },
  eyeIcon: {
    height: t.height.touch,
    width: t.height.touch,
  },
  eyeTarget: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
