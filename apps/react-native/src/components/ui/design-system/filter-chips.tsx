import { haptics } from '@/utils/haptics';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ScrollView, View, useWindowDimensions, type LayoutRectangle, type LayoutChangeEvent } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { SlidingSelection } from './sliding-selection';
import { useMotionReduced } from './use-motion-reduced';
import { Pressable } from '@/components/ui/pressable';
import { Copy, useDesign } from './primitives';
import { usePressFeedback } from './press-feedback';
import { TransitionView } from './transition-view';
import { designTokens as t } from '@/constants/design-tokens';

interface FilterOption {
  value: string;
  label: string;
  count?: number;
}

/** Compact filter surfaces retain separate, nonoverlapping 44-point touch targets. */
export function FilterChips({
  options,
  value,
  onChange,
  label,
  uniform = false,
}: {
  uniform?: boolean;
  options: FilterOption[];
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const c = useDesign();
  const reduced = useMotionReduced();
  const [layouts, setLayouts] = useState<Record<string, LayoutRectangle>>({});
  const [minWidth, setMinWidth] = useState<number>();
  const selectedLayout = options.some((option) => option.value === value) ? layouts[value] : undefined;
  const scroll = useRef<ScrollView>(null);
  const measurements = useRef({ viewport: 0, content: 0, offset: 0 });
  // Native scrolling can start a frame after the next tap. Aim from the latest requested
  // destination, but draw the edge fades from the actual offset reported by the viewport.
  const pending = useRef<{ x: number; animated: boolean; reversalFor?: string } | null>(null);
  const revealSelection = useCallback(() => {
    const { viewport, content, offset } = measurements.current;
    if (!selectedLayout || !viewport || content <= viewport) {
      pending.current = null;
      return;
    }
    if (pending.current?.reversalFor !== undefined && pending.current.reversalFor !== value) pending.current = null;
    const request = pending.current;
    const origin = request?.x ?? offset;
    const left = selectedLayout.x - t.layout.label;
    const right = selectedLayout.x + selectedLayout.width + t.layout.label;
    const next = left < origin ? left : right > origin + viewport ? right - viewport : origin;
    const x = Math.max(0, Math.min(next, content - viewport));
    if (Math.abs(x - origin) <= 1 && !(reduced && request?.animated)) return;
    const atTarget = Math.abs(offset - x) <= 1;
    const animated = !reduced && !atTarget;
    // iOS can ignore a scroll to the current offset while an older animation is
    // queued. Only that reversal needs to outlive a zero or subpoint scroll event.
    pending.current = { x, animated, reversalFor: request?.animated && atTarget ? value : undefined };
    scroll.current?.scrollTo({ x, animated });
  }, [selectedLayout, reduced, value]);
  useEffect(revealSelection, [revealSelection]);

  // `shown`: a side whose fade has appeared once. Until then it isn't mounted: chips that fit never draw one.
  const [edges, setEdges] = useState({ left: 0, right: 0, shown: { left: false, right: false } });
  const updateEdges = () => {
    const { viewport, content, offset } = measurements.current;
    const maximum = Math.max(0, content - viewport);
    const position = Math.max(0, Math.min(offset, maximum));
    // Only the last few points of a drag change the cue's strength. Across the
    // rest of the scroll range these values stay at 1, avoiding extra renders.
    const strength = (distance: number) =>
      viewport > 0 ? Math.min(1, Math.max(0, (distance - 1) / t.layout.inset)) : 0;
    const left = strength(position);
    const right = strength(maximum - position);
    setEdges((previous) =>
      previous.left === left && previous.right === right
        ? previous
        : {
            left,
            right,
            shown: { left: previous.shown.left || left > 0, right: previous.shown.right || right > 0 },
          },
    );
  };
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{
        width: '100%',
        maxWidth: '100%',
        minWidth: 0,
        minHeight: t.height.touch + t.segments.edge * 2,
        borderRadius: t.radius.choice,
        backgroundColor: c.well,
        flexShrink: 0,
        overflow: 'hidden',
        position: 'relative',
      }}
      onLayout={(event) => {
        measurements.current.viewport = event.nativeEvent.layout.width;
        if (uniform && options.length)
          setMinWidth(
            (measurements.current.viewport - 2 * t.segments.inset - (options.length - 1) * t.segments.gap) /
              options.length,
          );
        revealSelection();
        updateEdges();
      }}
    >
      <ScrollView
        ref={scroll}
        horizontal
        keyboardShouldPersistTaps="handled"
        testID="filter-scroll"
        showsHorizontalScrollIndicator={false}
        style={{ flexGrow: 0, minWidth: 0 }}
        scrollEventThrottle={16}
        onContentSizeChange={(width) => {
          measurements.current.content = width;
          revealSelection();
          updateEdges();
        }}
        onScrollBeginDrag={(event) => {
          pending.current = null;
          measurements.current.offset = event.nativeEvent.contentOffset.x;
        }}
        onScroll={(event) => {
          const offset = event.nativeEvent.contentOffset.x;
          measurements.current.offset = offset;
          const request = pending.current;
          if (request && Math.abs(request.x - offset) <= 1) {
            if (request.reversalFor === undefined) pending.current = null;
          } else if (request && !request.animated) {
            pending.current = null;
            scroll.current?.scrollTo({ x: request.x, animated: false });
          }
          updateEdges();
        }}
        contentContainerStyle={{
          flexGrow: 1,
          gap: t.segments.gap,
          paddingHorizontal: t.segments.inset,
          paddingVertical: t.segments.edge,
          alignItems: 'stretch',
        }}
      >
        {options.map((option) => (
          <Chip
            key={option.value}
            minWidth={uniform ? minWidth : undefined}
            option={option}
            onLayout={(event) => {
              const layout = event.nativeEvent.layout;
              setLayouts((previous) => {
                const old = previous[option.value];
                return old?.x === layout.x && old?.width === layout.width
                  ? previous
                  : { ...previous, [option.value]: layout };
              });
            }}
            selected={option.value === value}
            waitingForLayout={!selectedLayout}
            onPress={() => {
              if (option.value !== value) haptics.selection();
              else revealSelection();
              onChange(option.value);
            }}
          />
        ))}
        {selectedLayout && (
          <SlidingSelection x={selectedLayout.x} width={selectedLayout.width}>
            {options.map((option) => {
              const layout = layouts[option.value];
              return layout ? (
                <View
                  key={option.value}
                  style={{
                    position: 'absolute',
                    left: layout.x,
                    width: layout.width,
                    top: 0,
                    bottom: 0,
                    justifyContent: 'center',
                  }}
                >
                  <ChipLabel option={option} selected />
                </View>
              ) : null;
            })}
          </SlidingSelection>
        )}
      </ScrollView>
      {edges.shown.left ? <EdgeFade side="left" opacity={edges.left} /> : null}
      {edges.shown.right ? <EdgeFade side="right" opacity={edges.right} /> : null}
    </View>
  );
}

/** A passive overflow cue; fades appear only on sides with more scrollable content. */
function EdgeFade({ side, opacity }: { side: 'left' | 'right'; opacity: number }) {
  const c = useDesign();
  const surface = c.well;
  const reduced = useMotionReduced();
  const gradientId = `filter-edge-${useId().replace(/:/g, '')}`;
  return (
    <TransitionView
      testID={`filter-fade-${side}`}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      animate={{ opacity }}
      transition={{ duration: reduced ? 0 : t.motion.fast, easing: 'enter' }}
      style={{ position: 'absolute', top: 0, bottom: 0, [side]: 0, width: t.layout.inset }}
    >
      <Svg width="100%" height="100%" viewBox={`0 0 ${t.layout.inset} ${t.height.touch}`} preserveAspectRatio="none">
        <Defs>
          <LinearGradient
            id={gradientId}
            x1={side === 'left' ? '0%' : '100%'}
            x2={side === 'left' ? '100%' : '0%'}
            y1="0%"
            y2="0%"
          >
            {/* A soft shoulder and a long transparent tail blend the clipped
                edge without laying a broad, linear veil over the chip. */}
            {[
              [0, 1],
              [0.1, 0.96],
              [0.25, 0.78],
              [0.4, 0.5],
              [0.55, 0.22],
              [0.7, 0.065],
              [0.85, 0.008],
              [1, 0],
            ].map(([offset, alpha]) => (
              <Stop key={offset} offset={offset} stopColor={surface} stopOpacity={alpha} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width={t.layout.inset} height={t.height.touch} fill={`url(#${gradientId})`} />
      </Svg>
    </TransitionView>
  );
}

function ChipLabel({ option, selected = false }: { option: FilterOption; selected?: boolean }) {
  const c = useDesign();
  const small = useWindowDimensions().width < t.navigation.compactWidth;
  return (
    <View
      pointerEvents="none"
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: t.layout.label }}
    >
      <Copy
        size={small ? 'metadata' : 'label'}
        numberOfLines={1}
        style={{ fontFamily: t.font.medium, color: selected ? c.ink : c.muted }}
      >
        {option.label}
      </Copy>
      {option.count !== undefined && (
        <Copy
          size="metadata"
          numberOfLines={1}
          style={{ fontVariant: ['tabular-nums'], color: selected ? c.ink : c.muted }}
        >
          {option.count}
        </Copy>
      )}
    </View>
  );
}

function Chip({
  minWidth,
  option,
  selected,
  waitingForLayout,
  onPress,
  onLayout,
}: {
  option: FilterOption;
  minWidth?: number;
  selected: boolean;
  waitingForLayout: boolean;
  onPress: () => void;
  onLayout: (event: LayoutChangeEvent) => void;
}) {
  const c = useDesign();
  const press = usePressFeedback();
  const initial = selected && waitingForLayout;
  const small = useWindowDimensions().width < t.navigation.compactWidth;
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={option.label}
      accessibilityValue={option.count === undefined ? undefined : { text: String(option.count) }}
      accessibilityState={{ checked: selected }}
      aria-checked={selected}
      onPress={onPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      onLayout={onLayout}
      style={{
        flexGrow: 1,
        flexShrink: 0,
        minHeight: t.height.touch,
        minWidth: Math.max(t.height.touch, minWidth ?? 0),
        paddingHorizontal: small ? t.layout.related : t.layout.field,
        justifyContent: 'center',
        borderRadius: t.radius.choiceThumb,
      }}
    >
      {initial && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            top: t.segments.gap,
            bottom: t.segments.gap,
            backgroundColor: c.choice,
            borderRadius: t.radius.choiceThumb,
          }}
        />
      )}
      <TransitionView
        pointerEvents="none"
        animate={press.wash}
        transition={press.transition}
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          top: t.segments.gap,
          bottom: t.segments.gap,
          backgroundColor: c.ink,
          borderRadius: t.radius.choiceThumb,
        }}
      />
      <ChipLabel option={option} selected={initial} />
    </Pressable>
  );
}
