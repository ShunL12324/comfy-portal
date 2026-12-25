import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useMotionReduced } from './use-motion-reduced';
import { TransitionView } from './transition-view';
import { SlidingSelection } from './sliding-selection';
import { useWindowDimensions, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { MotiView } from 'moti';
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { type PortalIcon } from '@/constants/icons';
import { View as Box } from '@/components/ui/view';
import { Text } from '@/components/ui/text';
import { Heading } from '@/components/ui/heading';
import { Button, ButtonText } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { Input, InputField } from '@/components/ui/input';
import { Textarea, TextareaInput } from '@/components/ui/textarea';
import { Radio, RadioGroup, RadioLabel } from '@/components/ui/radio';
import {
  designColors,
  designTokens as t,
  iconStroke,
  type DesignMode,
  type IconSize,
  type TypeSize,
} from '@/constants/design-tokens';
import { DesignColorProvider, useDesign } from './design-context';
import { usePressFeedback } from './press-feedback';
import { useCompactControls } from './control-density';
import { actionIconGeometry, wrapsPastOneLine } from './action-geometry';

export { DesignColorProvider, useDesign };

const AppBarActionContext = createContext(false);
const labelStyle = {
  fontSize: t.type.body,
  lineHeight: t.leading.body,
  fontFamily: t.font.medium,
  fontWeight: '400',
  textAlign: 'center',
  margin: 0,
  padding: 0,
} as const;
export const AppBarActionProvider = AppBarActionContext.Provider;
/**
 * Set inside a modal sheet's content. `well` on `overlay` is nearly the same grey in Dark, so a tonal action
 * there takes the 1-point `line` edge a field has.
 */
const SheetSurfaceContext = createContext(false);
export const SheetSurfaceProvider = SheetSurfaceContext.Provider;
export function DesignScope({ mode, children }: React.PropsWithChildren<{ mode: DesignMode }>) {
  const c = designColors[mode];
  return (
    <DesignColorProvider value={c}>
      <Box style={{ flex: 1, backgroundColor: c.paper }}>{children}</Box>
    </DesignColorProvider>
  );
}
/** Quiet feedback glyphs share size and proportional stroke across nodes and sheets. */
export function StateIcon({
  icon: Glyph,
  size = t.icon.large,
  color,
}: {
  icon: PortalIcon;
  size?: IconSize;
  color?: string;
}) {
  const c = useDesign();
  return <Glyph width={size} height={size} strokeWidth={iconStroke(size)} color={color ?? c.muted} />;
}
export function Copy({
  children,
  mono = false,
  muted = false,
  size,
  style,
  ...props
}: Omit<React.ComponentProps<typeof Text>, 'size'> & { mono?: boolean; muted?: boolean; size?: TypeSize }) {
  const c = useDesign();
  const compact = useCompactControls();
  const resolvedSize = size ?? (compact ? 'label' : 'body');
  return (
    <Text
      {...props}
      style={[
        {
          color: muted ? c.muted : c.ink,
          fontSize: t.type[resolvedSize],
          lineHeight: t.leading[resolvedSize],
          letterSpacing: mono ? 0 : t.tracking[resolvedSize],
          ...(resolvedSize === 'section' ? { fontWeight: '500' as const } : {}),
        },
        style,
        mono ? { fontFamily: t.font.mono, fontVariant: ['tabular-nums'] } : undefined,
      ]}
    >
      {children}
    </Text>
  );
}
export function Title({
  children,
  compact = false,
  style,
  ...props
}: React.ComponentProps<typeof Heading> & { compact?: boolean }) {
  const c = useDesign();
  return (
    <Heading
      {...props}
      style={[
        {
          fontFamily: t.font.titleSemibold,
          fontWeight: '400',
          fontSize: compact ? t.type.heading : t.type.title,
          lineHeight: compact ? t.leading.heading : t.leading.title,
          letterSpacing: compact ? t.tracking.heading : t.tracking.title,
          color: c.ink,
        },
        style,
      ]}
    >
      {children}
    </Heading>
  );
}
export function Row({ children, style }: React.PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <Box
      className="flex-row items-center"
      style={[{ gap: t.layout.field, flexDirection: 'row', alignItems: 'center' }, style]}
    >
      {children}
    </Box>
  );
}
/** Set by `ActionRow`: a labelled `Action` reports when its label would not fit on one line. */
const ActionRowContext = createContext<((height: number, lineHeight: number) => void) | null>(null);
/**
 * Equal-width sheet actions, with each button retaining its full touch target.
 * When any label would wrap at that width, the buttons stack full-width
 * instead, the last (the primary action, by the Cancel-then-action order) on
 * top. A rotation or resize measures again from side by side.
 */
export function ActionRow({ children }: React.PropsWithChildren) {
  const { fontScale = 1 } = useWindowDimensions();
  // A smaller type size can make both buttons fit again without a width change.
  const [stackedAt, setStackedAt] = useState<number>();
  const stacked = stackedAt !== undefined && fontScale >= stackedAt;
  const width = React.useRef(0);
  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next <= 0) return;
    // The children's first measurements can arrive before the row's own layout.
    // Only extra room can make a stacked group fit side by side again.
    if (width.current > 0 && next > width.current) setStackedAt(undefined);
    width.current = next;
  };
  const reportOverflow = useCallback(
    (height: number, lineHeight: number) => {
      if (wrapsPastOneLine(height, lineHeight * fontScale)) setStackedAt(fontScale);
    },
    [fontScale],
  );
  return (
    <ActionRowContext.Provider value={stacked ? null : reportOverflow}>
      <Box
        onLayout={onLayout}
        style={{
          gap: t.layout.related,
          width: '100%',
          flexDirection: stacked ? 'column-reverse' : 'row',
          alignItems: stacked ? 'stretch' : 'center',
        }}
      >
        {React.Children.map(
          children,
          (child) => child && <Box style={stacked ? undefined : { flex: 1, minWidth: 0 }}>{child}</Box>,
        )}
      </Box>
    </ActionRowContext.Provider>
  );
}
/** A continuous group of related content. */
export function Panel({ children, style }: React.PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const c = useDesign();
  return (
    <Box style={[{ backgroundColor: c.card, borderRadius: t.radius.panel, overflow: 'hidden' }, style]}>{children}</Box>
  );
}
function RotatingActionIcon({
  icon: Icon,
  size,
  color,
  loading,
}: {
  icon: PortalIcon;
  size: IconSize;
  color: string;
  loading: boolean;
}) {
  const rotation = useSharedValue(0);
  const reduced = useMotionReduced();
  useEffect(() => {
    cancelAnimation(rotation);
    if (reduced) {
      rotation.set(0);
    } else if (loading) {
      // A quick retry continues from a pending return rather than resetting.
      const target = rotation.get() + 360;
      rotation.set(
        withRepeat(
          withTiming(target, { duration: t.motion.spin, easing: Easing.linear, reduceMotion: ReduceMotion.Never }),
          -1,
          false,
          undefined,
          ReduceMotion.Never,
        ),
      );
    } else {
      // Finish forwards at the same resting orientation, never snap or reverse.
      const angle = rotation.get();
      const target = Math.ceil(angle / 360) * 360;
      rotation.set(
        withTiming(target, {
          duration: Math.min(t.motion.base, ((target - angle) / 360) * t.motion.spin),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
    }
    return () => cancelAnimation(rotation);
  }, [loading, reduced, rotation]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.get()}deg` }] }));
  return (
    <Animated.View testID="button-rotating-icon" style={[{ width: size, height: size }, style]}>
      <Icon strokeWidth={iconStroke(size)} width={size} height={size} color={color} />
    </Animated.View>
  );
}

/**
 * A layer of `Action` that fades with the press on a solid action, and a plain view otherwise: a transparent action
 * shows its press as a wash, and a view that never animates needs no animated component (each one is set up on
 * mount).
 */
function PressLayer({
  fades,
  press,
  ...props
}: React.ComponentProps<typeof Box> & { fades: boolean; press: ReturnType<typeof usePressFeedback> }) {
  if (!fades) return <Box {...props} />;
  return <TransitionView animate={press.animate} transition={press.transition} {...props} />;
}
/** How far an icon's press ground reaches past its 36 surface on each side: a 40 × 36 ground. */
const WASH_OUTSET = t.layout.label / 2;

export function Action({
  children,
  kind: providedKind,
  destructive = false,
  icon,
  iconActive,
  disabled = false,
  loading = false,
  loadingAnimation = 'ring',
  reserve,
  onPress,
  onPressIn,
  onTouchStart,
  onTouchEnd,
  onTouchCancel,
  onLongPress,
  label,
  small = false,
  compact = false,
  fill = false,
  iconSize: providedIconSize,
  testID,
}: React.PropsWithChildren<{
  kind?: 'primary' | 'secondary' | 'text' | 'tonal';
  destructive?: boolean;
  icon?: PortalIcon;
  /** Opt in to a pressed preview and the glyph's committed state without animating ordinary actions. */
  iconActive?: boolean;
  disabled?: boolean;
  loading?: boolean;
  loadingAnimation?: 'ring' | 'rotate-icon';
  onPress?: () => void;
  onPressIn?: () => void;
  onTouchStart?: () => void;
  onTouchEnd?: () => void;
  onTouchCancel?: () => void;
  onLongPress?: () => void;
  label?: string;
  small?: boolean;
  /** A pill in a fixed tool row, aligned with the search field. */
  compact?: boolean;
  fill?: boolean;
  iconSize?: IconSize;
  testID?: string;
  /**
   * The fixed feedback slot: every label this action can show in place
   * ("Generate", "Submitting", "Saving"). The button holds the widest one and keeps its icon slot open for the
   * ring, so the verb changes where it is and the width never jumps.
   */
  reserve?: string[];
}>) {
  const c = useDesign();
  const inAppBar = useContext(AppBarActionContext);
  const onSheet = useContext(SheetSurfaceContext);
  const reportOverflow = useContext(ActionRowContext);
  const iconOnly = !children;
  const kind = providedKind ?? (inAppBar ? 'text' : 'secondary');
  const { iconSize, slot, spinner, gap } = actionIconGeometry({ iconOnly, inAppBar, iconSize: providedIconSize });
  // A labelled commitment can grow. Compact toolbar controls keep the platform target.
  const prominent = !small && !iconOnly && !inAppBar && (kind === 'primary' || kind === 'secondary');
  const targetHeight = prominent
    ? compact
      ? Math.max(t.height.search, t.height.touch)
      : t.height.action
    : t.height.touch;
  const surfaceHeight = prominent ? targetHeight : small ? t.height.small : t.height.control;
  const surfaceInset = (targetHeight - surfaceHeight) / 2;
  const labelType =
    prominent && compact
      ? { ...labelStyle, ...t.print.viewerType }
      : prominent
        ? {
            ...labelStyle,
            fontFamily: t.font.semibold,
            fontSize: t.type.section,
            lineHeight: t.leading.section,
            letterSpacing: t.tracking.section,
          }
        : labelStyle;
  const solid = kind === 'primary';
  const washes = !solid;
  // Pending commitments keep the current label and progress ring legible. Only
  // unavailable actions use the recessed fill with an inactive inscription.
  const unavailable = disabled && !loading;
  const solidColor = destructive ? c.dangerSolid : c.tint;
  const onSolidColor = destructive ? c.onDanger : c.onTint;
  const foreground = unavailable
    ? c.disabled
    : solid
      ? onSolidColor
      : destructive
        ? c.danger
        : kind === 'text' && !iconOnly
          ? c.tint
          : c.ink;
  const ActionIcon = icon;
  const press = usePressFeedback();
  // The ring mounts the first time the action loads and stays for its fade out; most actions never load.
  const [ringMounted, setRingMounted] = useState(loading);
  if (loading && !ringMounted) setRingMounted(true);
  const reduced = useMotionReduced();
  const hasIconSlot = !!(icon || loading || reserve);
  // Inset from the painted edge, including the temporary wash of a bare toolbar action.
  // Full-width actions have to share the row before falling back to a stacked layout.
  const labelInset = iconOnly
    ? 0
    : prominent && !fill
      ? t.layout.section
      : small || inAppBar || kind === 'text'
        ? t.layout.rowX
        : t.layout.inset;
  // Measurement labels stay mounted across a receipt. Give the button the
  // current action's name even on platforms that group those children.
  const spoken = label ?? (reserve && typeof children === 'string' ? children : undefined);
  const idleSlot = reserve && !icon && !loading ? slot + gap : 0;
  return (
    <Button
      testID={testID}
      accessibilityLabel={spoken}
      aria-label={spoken}
      aria-busy={loading}
      accessibilityState={{ disabled: disabled || loading, busy: loading }}
      isDisabled={disabled || loading}
      onPress={onPress}
      onLongPress={onLongPress}
      onPressIn={
        onPressIn
          ? () => {
              press.onPressIn();
              onPressIn();
            }
          : press.onPressIn
      }
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchCancel}
      onPressOut={press.onPressOut}
      variant="solid"
      action="default"
      className=""
      style={{
        minHeight: targetHeight,
        minWidth: t.height.touch,
        flexShrink: iconOnly || inAppBar || prominent ? 0 : 1,
        height: iconOnly ? targetHeight : 'auto',
        maxWidth: iconOnly ? undefined : '100%',
        paddingHorizontal: 0,
        paddingVertical: iconOnly ? 0 : prominent ? t.layout.field : surfaceInset + t.layout.label,
        paddingLeft: labelInset,
        paddingRight: labelInset,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        columnGap: 0,
        rowGap: 0,
        width: fill ? '100%' : iconOnly ? t.height.touch : undefined,
        borderRadius: t.radius.pill,
        borderWidth: 0,
        borderColor: 'transparent',
        backgroundColor: 'transparent',
        gap: 0,
        opacity: 1,
      }}
    >
      <PressLayer
        fades={solid}
        press={press}
        testID="button-surface"
        pointerEvents="none"
        style={{
          // Paint fill and border together; color interpolation can hide a label mid-selection.
          backgroundColor: solid
            ? unavailable
              ? c.weak
              : solidColor
            : kind === 'secondary' || kind === 'tonal'
              ? c.well
              : 'transparent',
          borderColor: kind === 'tonal' && onSheet ? c.line : 'transparent',
          position: 'absolute',
          top: surfaceInset,
          bottom: surfaceInset,
          left: iconOnly ? surfaceInset : 0,
          right: iconOnly ? surfaceInset : 0,
          borderRadius: t.radius.pill,
          // eslint-disable-next-line tokens/no-outlined-content -- tonal actions use an edge on a sheet
          borderWidth: 1,
        }}
      />
      {washes && press.touched ? (
        // A transparent action keeps its glyph and label and shows the ink wash under them: an icon gets a
        // 40 × 36 rounded ground, a labelled action its own surface.
        <TransitionView
          testID="button-wash"
          pointerEvents="none"
          animate={press.wash}
          transition={press.transition}
          style={{
            position: 'absolute',
            top: surfaceInset,
            bottom: surfaceInset,
            left: iconOnly ? surfaceInset - WASH_OUTSET : 0,
            right: iconOnly ? surfaceInset - WASH_OUTSET : 0,
            borderRadius: t.radius.pill,
            backgroundColor: c.ink,
            opacity: 0,
          }}
        />
      ) : null}
      {/* Measure every possible label at the width left by the real icon slot. A receipt or spinner
          should not force the action group to change layout while the user is pressing it. */}
      {reportOverflow &&
        typeof children === 'string' &&
        [...new Set([children, ...(reserve ?? [])])].map((text) => (
          <ButtonText
            key={text}
            testID="button-label-measure"
            pointerEvents="none"
            accessible={false}
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            onLayout={(event) => reportOverflow(event.nativeEvent.layout.height, labelType.lineHeight)}
            style={{
              ...labelType,
              position: 'absolute',
              top: 0,
              left: labelInset + (hasIconSlot ? slot + gap : 0),
              right: labelInset,
              opacity: 0,
            }}
          >
            {text}
          </ButtonText>
        ))}
      <PressLayer
        fades={solid}
        press={press}
        pointerEvents="none"
        style={{
          position: 'relative',
          zIndex: 1,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 1,
          minWidth: 0,
          columnGap: 0,
          rowGap: 0,
        }}
      >
        <TransitionView
          testID="button-icon-slot"
          animate={{
            width: hasIconSlot ? slot : 0,
            marginRight: hasIconSlot ? gap : 0,
          }}
          transition={{ type: 'timing', duration: reduced ? 0 : 180 }}
          style={{
            height: slot,
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            overflow: 'hidden',
          }}
        >
          {loadingAnimation === 'rotate-icon' && ActionIcon ? (
            <RotatingActionIcon icon={ActionIcon} size={iconSize} color={foreground} loading={loading} />
          ) : (
            <>
              {/* The bare ring, not Gluestack's ButtonSpinner: that one forces tabIndex 0, so the
                  resting (0×0) spinner was an invisible tab stop on web. */}
              {ringMounted ? (
                <Spinner
                  aria-hidden
                  accessibilityElementsHidden
                  animating={loading}
                  color={foreground}
                  size={spinner}
                  style={{ position: 'absolute', top: (slot - spinner) / 2, left: (slot - spinner) / 2 }}
                />
              ) : null}
              {!loading && ActionIcon ? (
                <ActionIcon
                  {...(iconActive == null ? {} : { active: iconActive, pressed: press.pressed })}
                  strokeWidth={iconStroke(iconSize)}
                  width={iconSize}
                  height={iconSize}
                  color={foreground}
                  style={{ width: iconSize, height: iconSize, margin: 0, padding: 0 }}
                />
              ) : null}
            </>
          )}
        </TransitionView>
        {children ? (
          // Keyed by the label, so a new verb mounts in place; a plain view (it never animates).
          <Box
            key={typeof children === 'string' && !reserve ? children : 'label'}
            // Share the vacant spinner slot between both edges without changing the measured width.
            style={{ flexShrink: 1, minWidth: 0, right: idleSlot / 2 }}
          >
            {/* Stack first. At the full available width even the longest commitment stays readable. */}
            <ButtonText
              testID="button-label"
              numberOfLines={inAppBar ? 1 : undefined}
              style={{ ...labelType, color: foreground }}
            >
              {children}
            </ButtonText>
            {/* Only intrinsic widths need spacers. A filled action already has its width, so the ring
                should sit one icon gap from the current verb, including a shorter running verb. */}
            {!fill &&
              reserve?.map((text) => (
                <ButtonText
                  key={text}
                  pointerEvents="none"
                  accessible={false}
                  aria-hidden
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  numberOfLines={1}
                  style={{ ...labelType, height: 0, opacity: 0 }}
                >
                  {text}
                </ButtonText>
              ))}
          </Box>
        ) : null}
      </PressLayer>
    </Button>
  );
}
/** The one field label: readable secondary ink, weighted above muted helper copy. */
export function FieldLabel({ children }: React.PropsWithChildren) {
  const c = useDesign();
  return (
    <Copy size="label" style={{ color: c.secondary, fontWeight: '500' }}>
      {children}
    </Copy>
  );
}
export function Field({
  label,
  optional,
  value,
  onChange,
  placeholder,
  mono = false,
  disabled = false,
  error,
  multiline = false,
  autoFocus = false,
  trailing,
}: {
  label: string;
  optional?: boolean;
  value: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  mono?: boolean;
  disabled?: boolean;
  error?: string;
  multiline?: boolean;
  /** Focus on mount, for a field that appears because you asked to type. */
  autoFocus?: boolean;
  /** Inline accessory in a single-line field, outside its editable text. */
  trailing?: React.ReactNode;
}) {
  const c = useDesign();
  const fieldBackground = c.well;
  const inner = {
    fontSize: t.type.section,
    lineHeight: t.leading.section,
    letterSpacing: mono ? 0 : t.tracking.body,
    color: c.ink,
    fontFamily: t.font.sans,
    fontVariant: mono ? ['tabular-nums' as const] : undefined,
    paddingHorizontal: t.layout.field,
  };
  return (
    <Box style={{ gap: t.layout.label }}>
      {optional ? (
        <Row style={{ flexWrap: 'wrap', gap: t.layout.field }}>
          <FieldLabel>{label}</FieldLabel>
          <Copy size="metadata" muted>
            Optional
          </Copy>
        </Row>
      ) : (
        <FieldLabel>{label}</FieldLabel>
      )}
      {multiline ? (
        <Textarea
          isDisabled={disabled}
          isInvalid={!!error}
          style={{
            backgroundColor: fieldBackground,
            borderRadius: t.radius.control,
            minHeight: 88,
          }}
        >
          <TextareaInput
            accessibilityLabel={label}
            aria-label={label}
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={c.muted}
            autoFocus={autoFocus}
            style={[inner, { lineHeight: t.leading.section, paddingVertical: t.layout.rowY, textAlignVertical: 'top' }]}
          />
        </Textarea>
      ) : (
        <Input
          isDisabled={disabled}
          isInvalid={!!error}
          style={{
            backgroundColor: fieldBackground,
            borderRadius: t.radius.control,
            minHeight: t.height.field,
            height: t.height.field,
          }}
        >
          <InputField
            accessibilityLabel={label}
            aria-label={label}
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={c.muted}
            autoFocus={autoFocus}
            style={[inner, { paddingVertical: 0, textAlignVertical: 'center', includeFontPadding: false }]}
          />
          {trailing}
        </Input>
      )}
      {error ? (
        <Copy accessibilityRole="alert" size="label" style={{ color: c.danger }}>
          {error}
        </Copy>
      ) : null}
    </Box>
  );
}
export function Segments({
  options,
  value,
  onChange,
  label = 'Selection',
  disabled = false,
  strong = false,
}: {
  options: string[];
  value: string;
  onChange: (value: string) => void;
  label?: string;
  disabled?: boolean;
  strong?: boolean;
}) {
  const c = useDesign();
  const [width, setWidth] = useState(0);
  const index = options.indexOf(value);
  const { edge, gap, inset } = strong ? { edge: 0, gap: 0, inset: t.node.controlInset } : t.segments;
  const cell = (width - 2 * inset - (options.length - 1) * gap) / Math.max(1, options.length);
  const offset = (i: number) => inset + i * (cell + gap);
  const labelStyle = {
    fontSize: strong ? t.node.modeText.fontSize : t.type.label,
    lineHeight: strong ? t.node.modeText.lineHeight : t.leading.label,
    fontFamily: t.font.medium,
    fontWeight: '400' as const,
    textAlign: 'center' as const,
  };
  return (
    <RadioGroup
      accessibilityLabel={label}
      aria-label={label}
      value={value}
      onChange={onChange}
      isDisabled={disabled}
      style={{ minHeight: t.height.touch }}
    >
      <Box
        onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
        style={{
          flexDirection: 'row',
          minHeight: t.height.touch,
          paddingHorizontal: inset,
          paddingVertical: edge,
          gap,
        }}
      >
        <Box
          pointerEvents="none"
          testID="segment-track"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            backgroundColor: c.well,
            borderRadius: strong ? t.radius.pill : t.radius.choice,
          }}
        />
        {options.map((o) => (
          <Radio
            key={o}
            value={o}
            accessibilityLabel={o}
            style={{
              flex: 1,
              minWidth: 0,
              justifyContent: 'center',
              minHeight: t.height.touch,
              paddingHorizontal: t.layout.label,
            }}
          >
            <RadioLabel numberOfLines={1} style={{ ...labelStyle, color: c.secondary, maxWidth: '100%' }}>
              {o}
            </RadioLabel>
          </Radio>
        ))}
        {cell > 0 && index >= 0 && (
          <SlidingSelection strong={strong} x={offset(index)} width={cell} inset={inset}>
            {options.map((o, i) => (
              <Box
                key={o}
                style={{
                  position: 'absolute',
                  left: offset(i),
                  width: cell,
                  paddingHorizontal: t.layout.label,
                  top: 0,
                  bottom: 0,
                  justifyContent: 'center',
                }}
              >
                <Text numberOfLines={1} style={{ ...labelStyle, color: strong ? c.onSolid : c.ink }}>
                  {o}
                </Text>
              </Box>
            ))}
          </SlidingSelection>
        )}
      </Box>
    </RadioGroup>
  );
}
/** Busy is neutral; degraded (amber) only when something needs the user (sheets.md §3.5). */
export type StatusState = 'ready' | 'busy' | 'degraded' | 'downloading' | 'offline' | 'error';
/** Resolve status colours in the local surface, including a dark header in light appearance. */
const STATUS_DOT = {
  ready: 'ready',
  busy: 'secondary',
  degraded: 'warning',
  downloading: 'secondary',
  offline: 'boundary',
  error: 'danger',
} as const;
export function Status({
  state = 'ready',
  label,
  pulse = state === 'busy',
  size = 'label',
  numberOfLines,
  style,
}: {
  state?: StatusState;
  label: string;
  /** The slow breath. Defaults to busy, but a state can be shown at rest. */
  pulse?: boolean;
  size?: TypeSize;
  numberOfLines?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Row style={[{ gap: t.layout.status }, style]}>
      <StatusDot state={state} pulse={pulse} />
      <Copy size={size} muted numberOfLines={numberOfLines} style={{ flexShrink: 1, minWidth: 0 }}>
        {label}
      </Copy>
    </Row>
  );
}
/** A status's dot alone, beside a name that already says what it belongs to (the server page's title). */
export function StatusDot({ state = 'ready', pulse = state === 'busy' }: { state?: StatusState; pulse?: boolean }) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const breathing = pulse && !reduced;
  return (
    <MotiView
      from={{ opacity: 1 }}
      animate={{ opacity: breathing ? t.opacity.disabled : 1 }}
      transition={{
        type: 'timing',
        duration: breathing ? t.motion.breathe / 2 : 0,
        reduceMotion: reduced ? ReduceMotion.Always : ReduceMotion.Never,
        easing: Easing.inOut(Easing.quad),
        loop: breathing,
      }}
    >
      <Box
        style={{
          width: 7,
          height: 7,
          borderRadius: t.radius.pill,
          ...(state === 'offline'
            ? { borderWidth: 1, borderColor: c.boundary }
            : { backgroundColor: c[STATUS_DOT[state]] }),
        }}
      />
    </MotiView>
  );
}
