import { Notice } from '@/components/ui/design-system/notice';
import { Copy, Row } from '@/components/ui/design-system/primitives';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { designTokens as t } from '@/constants/design-tokens';
import { retryConversationRead } from '@/features/ai-assistant/stores/use-conversation-read';
import { View } from 'react-native';

export function ConversationReadState({ failed, workflow = false }: { failed: boolean; workflow?: boolean }) {
  return (
    <View style={{ flex: 1, justifyContent: 'center', padding: t.layout.gutter }}>
      {failed ? (
        <Notice
          title="Couldn’t read conversations"
          action={{ label: 'Retry', onPress: () => retryConversationRead(workflow) }}
        >
          No saved conversations were replaced.
        </Notice>
      ) : (
        <Row style={{ justifyContent: 'center', gap: t.layout.field }}>
          <RotatingSpinner size="sm" />
          <Copy muted>Reading conversations…</Copy>
        </Row>
      )}
    </View>
  );
}
