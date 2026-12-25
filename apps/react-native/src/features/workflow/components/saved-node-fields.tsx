import { designTokens as t } from '@/constants/design-tokens';
import { parameterLabel } from '@/features/comfy-node/utils/schema-inputs';
import type { Node } from '@/features/workflow/types';
import { isLink } from '@/features/workflow/utils/apply-bypass';
import { isPrivateParameter } from '@/features/workflow/utils/sensitive-input';
import { View } from 'react-native';
import { Copy, Panel } from '@/components/ui/design-system/primitives';
import { displayedParameter } from '@/features/workflow/utils/run-nodes';

function valueLabel(key: string, value: unknown, names: Map<string, string>): string {
  if (isPrivateParameter(key, value)) return 'Private';
  if (isLink(value)) {
    return names.get(value[0]) ?? 'Missing input';
  }
  if (typeof value === 'boolean') return value ? 'On' : 'Off';
  if (value == null || value === '') return 'Empty';
  if (typeof value === 'object') return 'Structured value';
  if (typeof value === 'string') return displayedParameter(key, value);
  return String(value);
}

export function SavedNodeFields({ node, names, flat }: { node: Node; names: Map<string, string>; flat?: boolean }) {
  const fields = Object.entries(node.inputs ?? {});
  if (!fields.length) return <Copy muted>No parameters</Copy>;
  const content = (
    <View style={{ gap: flat ? t.layout.field : t.layout.section }}>
      {fields.map(([key, value]) => (
        <View key={key} style={{ gap: t.layout.label }}>
          <Copy size="label" muted>
            {parameterLabel(key)}
          </Copy>
          <Copy selectable testID={`reuse-value-${node.id}-${key}`}>
            {valueLabel(key, value, names)}
          </Copy>
        </View>
      ))}
    </View>
  );
  return flat ? content : <Panel style={{ padding: t.layout.inset }}>{content}</Panel>;
}
