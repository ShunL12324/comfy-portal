import { designTokens as t } from '@/constants/design-tokens';
import type { NodeCardAction } from '@/features/comfy-node/components/node/common/node-card-context';
import type { TreeItem } from '@/features/workflow/utils/node-tree';
import { Pressable, StyleSheet } from 'react-native';
import { useDesign } from '@/components/ui/design-system/primitives';
import { withOpacity } from '@/utils/color';
import { haptics } from '@/utils/haptics';

const pressStyle = [StyleSheet.absoluteFill, { borderRadius: t.radius.control }];

/** A single press surface below the text. A pin next to this view and editor
 * fields above it are independent responders, even during a long press. */
export function CardPressLayer({
  kind,
  id,
  label,
  hint,
  bypassed,
  enableTarget,
  onPress,
  onLongPress,
  onAction,
  testID,
}: {
  kind: TreeItem['kind'];
  id: string;
  label: string;
  hint?: string;
  bypassed: boolean;
  enableTarget?: string;
  /** Rows and subgraphs open on tap. Editable cards only handle long presses. */
  onPress?: () => void;
  onLongPress: () => void;
  onAction: (action: NodeCardAction) => void;
  testID?: string;
}) {
  const c = useDesign();
  const actions: { name: NodeCardAction; label: string }[] = [
    bypassed
      ? { name: 'enable', label: enableTarget ? `Enable ${enableTarget}` : 'Enable' }
      : { name: 'bypass', label: kind === 'subgraph' ? 'Bypass subgraph' : 'Bypass' },
  ];
  return (
    <Pressable
      // This layer has no className. Let RN resolve its pressed style directly:
      // NativeWind flattens a style callback to {}, leaving an empty target at height 0.
      cssInterop={false}
      testID={testID}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      accessibilityHint={[hint, 'Long press for node actions'].filter(Boolean).join('. ')}
      accessibilityActions={[
        ...(onPress ? [{ name: 'activate' as const }] : []),
        ...actions,
        { name: 'showMenu', label: 'Node actions' },
      ]}
      onAccessibilityAction={(event) => {
        const name = event.nativeEvent.actionName;
        if (name === 'activate') onPress?.();
        else if (name === 'showMenu') onLongPress();
        else onAction(name as NodeCardAction);
      }}
      onPress={onPress}
      onLongPress={() => {
        haptics.light();
        onLongPress();
      }}
      style={({ pressed }) => [
        pressStyle,
        pressed && onPress ? { backgroundColor: withOpacity(c.ink, t.opacity.pressWash) } : undefined,
      ]}
    />
  );
}
