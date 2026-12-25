import { ShimmerText } from '@/components/self-ui/shimmer-text';
import { EdgeFade } from '@/components/ui/design-system/edge-fade';
import { GlassSurface } from '@/components/ui/design-system/glass';
import { LiveDot } from '@/components/ui/design-system/live-dot';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ArrowUpRight } from '@/constants/icons';
import { runningTurns, useAgentActivityStore } from '@/features/ai-assistant/stores/agent-activity-store';
import { memo, useMemo } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * While the agent works and you are on another screen: its conversation and
 * what it is doing right now, one tap from going back to it. With several
 * running, the latest started shows and the rest are counted. It takes the bottom of the screen, so nothing it covers is
 * out of reach.
 *
 * `floating` (glass, or its blur off iOS 26): a bar over the page, like Music's mini player;
 * the page pads its content by the height `onLayout` reports
 * (useFloatingInsets). Otherwise it is a band of its own under the page.
 */
export const AgentLiveBar = memo(function AgentLiveBar({
  onOpen,
  floating = false,
  onLayout,
}: {
  onOpen: (conversationId: string) => void;
  floating?: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const c = useDesign();
  const insets = useSafeAreaInsets();
  const runs = useAgentActivityStore((s) => s.runs);
  const running = useMemo(() => runningTurns(runs), [runs]);
  const current = running[0];
  if (!current) return null;
  const others = running.length - 1;
  const height = t.height.touch + t.layout.related;
  const card = (
    <PressSurface
      testID="agent-live-bar"
      accessibilityRole="button"
      accessibilityLabel={`The agent is working on “${current.title}”: ${current.line}${
        others ? `, and on ${others} more ${others === 1 ? 'conversation' : 'conversations'}` : ''
      }`}
      accessibilityHint="Opens the conversation"
      onPress={() => onOpen(current.conversationId)}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.layout.field,
        minHeight: height,
        paddingLeft: floating ? t.layout.gutter : t.layout.inset,
        paddingRight: floating ? t.layout.inset : t.layout.field,
        borderRadius: floating ? height / 2 : t.radius.large,
        ...(!floating && { borderWidth: 1, borderColor: c.line, backgroundColor: c.card }),
      }}
    >
      <LiveDot />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Copy size="label" numberOfLines={1} style={{ fontWeight: '600' }}>
          {current.title}
        </Copy>
        <ShimmerText text={current.line} active />
      </View>
      {others > 0 && (
        <Copy size="label" muted style={{ fontVariant: ['tabular-nums'] }}>
          +{others}
        </Copy>
      )}
      <ArrowUpRight size={t.icon.control} strokeWidth={iconStroke(t.icon.control)} color={c.muted} />
    </PressSurface>
  );
  return (
    <View
      pointerEvents={floating ? 'box-none' : undefined}
      onLayout={onLayout}
      style={{
        backgroundColor: floating ? 'transparent' : c.paper,
        paddingLeft: t.layout.gutter + insets.left,
        paddingRight: t.layout.gutter + insets.right,
        paddingTop: t.layout.related,
        paddingBottom: Math.max(insets.bottom, t.layout.related),
        ...(floating && { position: 'absolute', left: 0, right: 0, bottom: 0 }),
      }}
    >
      {/* What scrolls under it dissolves; the glass reads on its own, so the fade only settles the home indicator. */}
      {floating && <EdgeFade edge="bottom" color={c.paper} solid={0.15} />}
      {floating ? (
        <GlassSurface interactive style={{ borderRadius: height / 2 }}>
          {card}
        </GlassSurface>
      ) : (
        card
      )}
    </View>
  );
});
