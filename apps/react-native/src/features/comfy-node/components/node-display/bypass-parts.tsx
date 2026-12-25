import { Action, Copy, useDesign } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { AlertTriangle, Route } from '@/constants/icons';
import type { Segment } from '@/features/workflow/utils/bypass-summary';
import { bypassTag } from '@/features/workflow/utils/bypass-summary';
import { View } from 'react-native';

/** The card explains the route to a screen reader. Show the lost input
 * visibly too if the bypass prevents an input from reaching its destination. */
export function BypassLine({
  segments,
  breaks,
  enableLabel,
  onEnable,
}: {
  segments: Segment[];
  breaks: number;
  enableLabel: string;
  onEnable: () => void;
}) {
  const c = useDesign();
  const Icon = breaks ? AlertTriangle : Route;
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.layout.related }}>
        <Icon size={t.icon.medium} color={breaks ? c.warning : c.muted} />
        <Copy style={{ flex: 1, color: breaks ? c.warning : c.ink }}>{bypassTag(breaks)}</Copy>
        <View style={{ marginRight: -t.layout.rowX }}>
          <Action kind="text" label={enableLabel} onPress={onEnable}>
            Enable
          </Action>
        </View>
      </View>
      {breaks > 0 && (
        <Copy size="metadata" style={{ color: c.warning }}>
          {segments.map((part) => part.text).join('')}
        </Copy>
      )}
    </View>
  );
}
