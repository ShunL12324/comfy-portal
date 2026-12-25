import { Notice } from '@/components/ui/design-system/notice';
import { Copy } from '@/components/ui/design-system/primitives';
import { RotatingSpinner } from '@/components/ui/rotating-spinner';
import { designTokens as t } from '@/constants/design-tokens';
import { X } from '@/constants/icons';
import { useLostRunsStore } from '@/features/generation/stores/lost-runs-store';
import type { ResultLabel } from '@/features/generation/utils/result-labels';
import { View } from 'react-native';

/** A result page for an output that is still downloading. */
export function PendingResultPage({ position, total }: { position: number; total: number }) {
  return (
    <View
      className="bg-surface-base"
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: t.layout.section }}
    >
      <RotatingSpinner size="sm" accessibilityLabel={`Saving result ${position} of ${total}`} />
    </View>
  );
}

/** The count belongs beside the title. Nothing is painted over the photo. */
export function ResultBadge({ label, index, total }: { label: ResultLabel; index: number; total: number }) {
  const type = label.kind === 'video' ? 'Video' : 'Image';
  return (
    <Copy size="metadata" muted numberOfLines={1} style={{ fontVariant: ['tabular-nums'] }}>
      {total > 1 ? `${index + 1} of ${total}` : type}
    </Copy>
  );
}

/**
 * A run the server confirmed it no longer has, kept on its workflow after the toast fades (design.md, Run page).
 * Dismiss clears it; so does the next Generate. Nothing here runs it again.
 */
export function LostRunNotice({ serverId, workflowId }: { serverId: string; workflowId: string }) {
  const clear = useLostRunsStore((state) => state.clear);
  return (
    <Notice
      testID="run-lost-notice"
      title="Generation lost"
      action={{ label: 'Dismiss', icon: X, onPress: () => clear(serverId, workflowId) }}
    >
      The server no longer has this generation. Generate to run it again.
    </Notice>
  );
}
