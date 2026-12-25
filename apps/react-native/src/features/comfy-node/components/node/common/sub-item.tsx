import { useNodeCard } from './node-card-context';
import { isLink } from '@/features/workflow/utils/apply-bypass';
import { Copy } from '@/components/ui/design-system/primitives';
import { Node } from '@/features/workflow/types';
import type { ReactNode } from 'react';
import { View, useWindowDimensions } from 'react-native';
import { designTokens as t } from '@/constants/design-tokens';

interface SubItemProps {
  title: string;
  children?: ReactNode;
  className?: string;
  rightComponent?: ReactNode;
  node?: Node;
  dependencies?: string[];
  /**
   * The title on the left and the control on the right of one row, for a control that fits beside its name (an
   * inline stepper): a thumb starts from the left edge and the value sits where it is read.
   */
  inline?: boolean;
  choice?: boolean;
  accessory?: ReactNode;
}

export default function SubItem({
  title,
  children,
  className,
  rightComponent,
  node,
  dependencies,
  inline,
  choice,
  accessory,
}: SubItemProps) {
  const card = useNodeCard();
  const { fontScale } = useWindowDimensions();
  // An Input sources row is the sole way to follow a connected socket. Do
  // not show the target widget as though it were safe to overwrite the link.
  if (node && dependencies?.some((key) => isLink(node.inputs[key]))) {
    if (card) return null;
    return <Copy muted>{title} · Linked input</Copy>;
  }
  if (node && dependencies?.some((key) => node.inputs[key] === undefined)) return null;
  if (choice && card) return <View className={className}>{children}</View>;
  const stack = fontScale > 1.25 && (inline || rightComponent);
  const caption = (
    <View style={{ flexDirection: 'row', alignItems: 'center', minWidth: 0, flex: stack ? undefined : 1 }}>
      <Copy style={[t.node.controlText, { fontFamily: t.font.medium, flexShrink: 1 }]}>{title}</Copy>
      {accessory}
    </View>
  );
  if (inline)
    return (
      <View
        className={className}
        style={{
          flexDirection: stack ? 'column' : 'row',
          alignItems: stack ? 'stretch' : 'center',
          gap: t.node.inlineGap,
          minHeight: t.height.touch,
        }}
      >
        {caption}
        {rightComponent}
        {children}
      </View>
    );
  return (
    <View className={className}>
      <View
        style={{
          flexDirection: stack ? 'column' : 'row',
          alignItems: stack ? 'stretch' : 'center',
          gap: t.node.inlineGap,
          marginBottom: children ? t.node.inlineGap : 0,
        }}
      >
        {caption}
        {rightComponent}
      </View>
      {children}
    </View>
  );
}
