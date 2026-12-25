import { createContext, useContext, useSyncExternalStore } from 'react';
import { View } from 'react-native';
import { Action, Copy, Row, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { reviews } from '@/features/agent/tools/command-review';

export const PortalThread = createContext<string | undefined>(undefined);

/** Only a streaming shell part can receive an in-memory question. A card
 * re-mounted from an old transcript is inert, even if a model repeats its ID. */
export function PortalChoice({ call }: { call: string }) {
  const thread = useContext(PortalThread);
  const c = useDesign();
  const pending = useSyncExternalStore(reviews.subscribe, () => (thread ? reviews.read(thread, call) : undefined));
  if (!pending) return null;
  const { card, decide } = pending;
  return (
    <View
      style={{ padding: t.layout.inset, backgroundColor: c.card, borderRadius: t.radius.panel, gap: t.layout.related }}
    >
      <Copy style={{ fontFamily: t.font.semibold }} accessibilityLiveRegion="polite">
        {card.title}
      </Copy>
      {!!card.detail && (
        <Copy size="label" muted>
          {card.detail}
        </Copy>
      )}
      <Row style={{ justifyContent: 'space-between', gap: t.layout.related, flexWrap: 'wrap' }}>
        <Action kind="text" small testID="assistant-deny" onPress={() => decide(false)}>
          Deny
        </Action>
        <Action kind="primary" small testID="assistant-allow" onPress={() => decide(true)}>
          Allow once
        </Action>
      </Row>
    </View>
  );
}
