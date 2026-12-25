import { Copy, useDesign } from '@/components/ui/design-system/primitives';
import { ContentGroup, ItemRow } from '@/components/ui/design-system/sheet-content';
import { designTokens as t, iconStroke } from '@/constants/design-tokens';
import { ArrowUpRight } from '@/constants/icons';
import { PressSurface } from '@/components/ui/design-system/press-surface';
import { View, useWindowDimensions } from 'react-native';

export interface Welcome {
  title: string;
  description?: string;
  ideas: readonly string[];
  testID: string;
}

export function RequestIdeas({ ideas, onSend }: { ideas: readonly string[]; onSend: (text: string) => void }) {
  const c = useDesign();
  return (
    <ContentGroup>
      {ideas.map((idea) => (
        <ItemRow
          key={idea}
          title={idea}
          accessibilityLabel={`Send request, ${idea}`}
          onPress={() => onSend(idea)}
          trailing={<ArrowUpRight size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.muted} />}
        />
      ))}
    </ContentGroup>
  );
}

/** These examples send only the visible prompt. Opening a conversation never runs a tool. */
export function ChatWelcome({
  welcome,
  onSend,
  hasSource,
}: {
  welcome: Welcome;
  onSend: (text: string) => void;
  hasSource: boolean;
}) {
  const c = useDesign();
  const { height, fontScale } = useWindowDimensions();
  const space =
    height > 720 && fontScale < 1.3 ? Math.min(t.layout.inset * 4 + t.layout.related, height * 0.08) : t.layout.inset;
  return (
    <View
      testID={welcome.testID}
      style={{ gap: t.layout.gutter, paddingTop: hasSource ? Math.max(0, space - t.chat.messageGap) : space }}
    >
      <View style={{ gap: t.layout.field }}>
        <Copy accessibilityRole="header" size="title" style={{ ...t.chat.welcome, fontFamily: t.font.titleSemibold }}>
          {welcome.title}
        </Copy>
        {welcome.description && <Copy muted>{welcome.description}</Copy>}
      </View>
      <View>
        {welcome.ideas.slice(0, 3).map((idea, index) => (
          <PressSurface
            key={idea}
            accessibilityRole="button"
            accessibilityLabel={`Send request, ${idea}`}
            onPress={() => onSend(idea)}
            feedback="row"
            style={{
              minHeight: t.height.action,
              flexDirection: 'row',
              alignItems: 'center',
              paddingVertical: t.layout.rowY,
              gap: t.layout.field,
              borderTopColor: c.line,
              borderTopWidth: index ? 1 : 0,
            }}
          >
            <Copy style={{ flex: 1, fontFamily: t.font.medium }}>{idea}</Copy>
            <ArrowUpRight size={t.icon.medium} strokeWidth={iconStroke(t.icon.medium)} color={c.muted} />
          </PressSurface>
        ))}
      </View>
    </View>
  );
}
