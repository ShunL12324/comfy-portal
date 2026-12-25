import { Copy, Status, useDesign } from '@/components/ui/design-system/primitives';
import { TransitionView } from '@/components/ui/design-system/transition-view';
import { useGenerationNodeState } from '@/features/generation/context/generation-context';
import { Node } from '@/features/workflow/types';
import { ReactNode, useRef } from 'react';
import { View } from 'react-native';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ControlDensityProvider } from '@/components/ui/design-system/control-density';
import { AlertTriangle } from '@/constants/icons';
import { BypassLine } from '../../node-display/bypass-parts';
import { CardPressLayer } from '../../node-display/card-press-layer';
import { useNodeCard } from './node-card-context';

export interface BaseNodeProps {
  node: Node;
  children: ReactNode;
  badges?: ReactNode;
}

/** The Run inspector owns the heading, inset and opaque surface. The card's
 * press layer stays behind controls so a field never triggers a menu as well. */
export default function BaseNode({ node, children, badges }: BaseNodeProps) {
  const { isCurrentNode, isGenerating } = useGenerationNodeState(node.id);
  const running = isCurrentNode && isGenerating;
  const c = useDesign();
  const card = useNodeCard();
  const state = card?.state(node.id);
  const bypass = state?.bypass;
  const ref = useRef<View>(null);

  const title = (node.class_type && card?.titleOf?.(node.id)) || node._meta?.title || node.class_type;
  const isUnknown = !node._meta?.title && !node.class_type;
  const edge = running ? c.tint : state?.held ? c.ink : bypass ? c.faint : c.subtle;

  return (
    <ControlDensityProvider value="compact">
      <View ref={ref} collapsable={false} style={{ marginVertical: card ? 0 : t.node.cardGap / 2 }}>
        <TransitionView
          testID={`node-card-${node.id}`}
          animate={{ borderColor: edge }}
          transition={{ type: 'timing', duration: 200 }}
          style={{
            backgroundColor: card ? 'transparent' : bypass ? 'transparent' : c.workspaceCard,
            overflow: card ? 'visible' : 'hidden',
            borderRadius: card ? 0 : t.radius.panel,
            borderWidth: card ? 0 : 1,
            borderStyle: bypass ? 'dashed' : 'solid',
          }}
        >
          {card ? (
            <CardPressLayer
              kind="node"
              id={node.id}
              testID={`node-card-press-${node.id}`}
              label={bypass ? `${title}, bypassed` : title || 'Unknown node'}
              hint={bypass?.spoken}
              bypassed={!!bypass}
              enableTarget={bypass && !bypass.own ? bypass.keyTitle : undefined}
              onLongPress={() => card.openActions(node.id, ref.current)}
              onAction={(action) => card.run(bypass && action === 'enable' ? bypass.key : node.id, action)}
            />
          ) : null}
          <View pointerEvents="box-none" style={{ padding: card ? 0 : t.node.inset }}>
            <View
              pointerEvents="box-none"
              style={{
                marginBottom: t.node.headerGap,
                display: card && !badges && !running ? 'none' : 'flex',
              }}
              className="flex-row items-center justify-between"
            >
              {/* The press layer already says the title, and reads the bypass line as its hint. */}
              <View
                pointerEvents="none"
                accessibilityElementsHidden={!!card}
                importantForAccessibility={card ? 'no-hide-descendants' : 'auto'}
                className="flex-1 flex-row items-center"
                style={{ minWidth: 0 }}
              >
                {state?.path ? (
                  <Copy mono size="metadata" muted numberOfLines={1}>
                    {state.path}
                  </Copy>
                ) : null}
                <Copy
                  size="label"
                  style={[
                    t.node.title,
                    { flexShrink: 1 },
                    isUnknown ? { color: c.danger } : bypass ? { color: c.secondary } : undefined,
                  ]}
                  className="truncate"
                  numberOfLines={1}
                  strikeThrough={isUnknown}
                >
                  {card ? 'Parameters' : title || 'UNKNOWN_NODE'}
                </Copy>
              </View>
              <View className="gap-2 flex-row items-center">
                {running ? <Status state="busy" label="running" /> : null}
                {badges}
              </View>
            </View>
            {bypass ? (
              <BypassLine
                segments={bypass.line}
                breaks={bypass.breaks}
                enableLabel={bypass.own ? `Enable ${title}` : `Enable ${bypass.keyTitle}`}
                onEnable={() => card?.run(bypass.key, 'enable')}
              />
            ) : null}
            {(!bypass || card) && (
              <View style={{ gap: t.node.fieldGap, marginTop: bypass ? t.layout.field : 0 }}>
                {state?.broken?.map((link) => (
                  <View key={link.input} accessible className="flex-row" style={{ gap: t.layout.status }}>
                    <AlertTriangle
                      size={t.icon.micro}
                      strokeWidth={iconStroke(t.icon.micro)}
                      color={c.warning}
                      style={{ marginTop: t.layout.badgeY }}
                    />
                    <Copy size="metadata" style={{ flex: 1, color: c.warning }}>
                      <Copy size="metadata" style={{ fontFamily: t.font.medium, color: c.warning }}>
                        {link.input}
                      </Copy>
                      {` has no input while ${link.source} is bypassed. `}
                      {link.required ? 'Generate is blocked.' : 'It runs without it.'}
                    </Copy>
                  </View>
                ))}
                {children}
              </View>
            )}
          </View>

          {/* Sits on the node's own bottom edge rather than floating above it. */}
          {running ? <View className="bottom-0 left-0 right-0 h-0.5 bg-tint absolute" /> : null}
        </TransitionView>
      </View>
    </ControlDensityProvider>
  );
}
