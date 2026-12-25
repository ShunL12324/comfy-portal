import React, { useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import Animated, { Easing, FadeInRight, FadeOutRight, LinearTransition, ReduceMotion } from 'react-native-reanimated';
import { CircleX, Search, X } from '@/constants/icons';
import { View as Box } from '@/components/ui/view';
import { Input, InputField, InputSlot } from '@/components/ui/input';
import { EmptyState } from '@/components/self-ui/empty-state';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { useMotionReduced } from './use-motion-reduced';
import { Action, useDesign } from './primitives';
import { noMatchLine, searchChrome, type SearchCancelMode } from './search-field-state';

// The live preference gates these builders. Do not reapply Reanimated's launch snapshot.
const SLIDE = LinearTransition.duration(t.motion.base)
  .easing(Easing.bezier(...t.easing.enter))
  .reduceMotion(ReduceMotion.Never);
const SHOW_CANCEL = FadeInRight.duration(t.motion.base).reduceMotion(ReduceMotion.Never);
const HIDE_CANCEL = FadeOutRight.duration(t.motion.fast).reduceMotion(ReduceMotion.Never);

/**
 * The one search field. A solid filled field, never glass: page search sits on the
 * solid part of a floating bar and sheet search on the sheet, so glass would have nothing to show through.
 * It behaves like iOS's search bar: the magnifier, "Search <things>" as the placeholder, a clear (ⓧ) while
 * there is text, and on iOS a Cancel that slides in on focus and, tapped, clears the text and closes the
 * keyboard. Android keeps Material's field (no Cancel; Back closes the keyboard) unless `cancel="always"`.
 * Works on pages and in any sheet: the input is sheet-aware. Pair the results list with
 * `keyboardDismissMode="on-drag"` and an empty result with `SearchNoMatch`.
 */
export function SearchField({
  label,
  placeholder,
  value,
  onChange,
  onCancel,
  cancel = 'auto',
  autoFocus = false,
  disabled = false,
  surface = 'inset',
}: {
  /** "Search servers": the accessibility label, and the placeholder unless one is given. */
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
  /** After Cancel cleared the text and closed the keyboard, for a search that is a mode (it ends it). */
  onCancel?: () => void;
  cancel?: SearchCancelMode;
  /** Focus on mount, for a field that appears because you asked to search. */
  autoFocus?: boolean;
  disabled?: boolean;
  surface?: 'inset' | 'workspace-card';
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const [focused, setFocused] = useState(false);
  const { showClear, showCancel } = searchChrome({ value, focused, disabled, cancel, platform: Platform.OS });
  // As on iOS, clearing keeps you typing: the slot focuses the field after its press.
  const clear = () => onChange('');
  const end = () => {
    onChange('');
    // Blurs the focused field, on a page or in a sheet.
    Keyboard.dismiss();
    onCancel?.();
  };
  return (
    <Box style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
      {/* The field gives way as Cancel slides in from the trailing edge, as iOS's does; at once under Reduce Motion. */}
      <Animated.View layout={reduced ? undefined : SLIDE} style={{ flex: 1 }}>
        <Input
          isDisabled={disabled}
          style={{
            backgroundColor: surface === 'workspace-card' ? c.workspaceCard : c.well,
            borderRadius: t.radius.control,
            minHeight: Math.max(t.height.touch, t.height.search),
            height: Math.max(t.height.touch, t.height.search),
          }}
        >
          {/* Decorative; a tap on it focuses the field. */}
          <InputSlot
            importantForAccessibility="no"
            style={{ paddingLeft: t.layout.field, height: t.height.touch, justifyContent: 'center' }}
          >
            <Search color={c.muted} size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} />
          </InputSlot>
          <InputField
            accessibilityRole="search"
            accessibilityLabel={label}
            aria-label={label}
            value={value}
            onChangeText={onChange}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            placeholder={placeholder ?? label}
            placeholderTextColor={c.muted}
            autoFocus={autoFocus}
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            autoComplete="off"
            returnKeyType="search"
            enablesReturnKeyAutomatically
            // Our own clear button, so it looks and behaves the same on iOS, Android and web.
            clearButtonMode="never"
            style={{
              fontSize: t.type.section,
              letterSpacing: t.tracking.body,
              color: c.ink,
              fontFamily: t.font.medium,
              height: t.height.touch,
              paddingVertical: 0,
              paddingLeft: t.layout.related,
              paddingRight: showClear ? 0 : t.layout.field,
              marginRight: showClear ? t.layout.related : 0,
              textAlignVertical: 'center',
              includeFontPadding: false,
            }}
          />
          {showClear ? (
            <InputSlot
              // Gluestack hides slots from assistive tech; this one is a control.
              accessibilityElementsHidden={false}
              importantForAccessibility="yes"
              accessible
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              aria-label="Clear search"
              onPress={clear}
              style={{ width: t.height.touch, height: t.height.touch, justifyContent: 'center' }}
            >
              <CircleX fill={c.muted} color={c.well} size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} />
            </InputSlot>
          ) : null}
        </Input>
      </Animated.View>
      {showCancel ? (
        <Animated.View
          entering={reduced ? undefined : SHOW_CANCEL}
          exiting={reduced ? undefined : HIDE_CANCEL}
          // The label, not its button's inset, ends on the content edge; the target reaches into the margin.
          style={{ marginRight: -t.layout.rowX }}
        >
          <Action kind="text" label="Cancel search" onPress={end}>
            Cancel
          </Action>
        </Animated.View>
      ) : null}
    </Box>
  );
}

/**
 * The one no-match state, on pages and in sheets: one muted line naming the query, top-aligned, and the way
 * out (Clear search, or the filter's own reset). Drawn instead of the results, never under them.
 */
export function SearchNoMatch({
  things,
  query,
  onClear,
  actionLabel = 'Clear search',
  testID,
  centered = false,
}: {
  /** Plural noun: "servers", "nodes". */
  things: string;
  query: string;
  onClear: () => void;
  actionLabel?: string;
  testID?: string;
  centered?: boolean;
}) {
  if (centered)
    return (
      <EmptyState
        align="center"
        icon={Search}
        title={`No matching ${things}`}
        testID={testID}
        action={
          <Action testID={testID && `${testID}-clear`} kind="text" onPress={onClear}>
            {actionLabel}
          </Action>
        }
      />
    );
  return (
    <EmptyState
      testID={testID}
      action={
        <Action testID={testID && `${testID}-clear`} kind="secondary" small icon={X} onPress={onClear}>
          {actionLabel}
        </Action>
      }
    >
      {noMatchLine(things, query)}
    </EmptyState>
  );
}
