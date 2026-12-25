import { NodeDisclosure } from './node-disclosure';
import { Collapsible } from '@/components/ui/design-system/collapsible';
import { designTokens as t } from '@/constants/design-tokens';
import { advancedSectionKey, useAdvancedSectionStore } from '@/features/comfy-node/stores/advanced-section-store';
import { SchemaFieldDef, changedFieldCount } from '@/features/comfy-node/utils/schema-fields';
import { Node } from '@/features/workflow/types';
import { NodeSchema } from '@/services/node-schema';
import { View } from 'react-native';
import SchemaFieldList from './schema-field-list';

interface AdvancedSectionProps {
  node: Node;
  workflowId: string;
  serverId: string;
  schema: NodeSchema | null;
  /** The node's advanced fields, already filtered; see `partitionFields`. */
  fields: SchemaFieldDef[];
}

/**
 * The node's rarely-touched inputs, collapsed at its bottom edge.
 *
 * The spoken label includes settings that differ from their defaults. Open or closed is
 * remembered per node.
 */
export default function AdvancedSection({ node, workflowId, serverId, schema, fields }: AdvancedSectionProps) {
  const key = advancedSectionKey(workflowId, node.id);
  const open = useAdvancedSectionStore((state) => state.open[key] === true);
  const setOpen = useAdvancedSectionStore((state) => state.setOpen);

  if (fields.length === 0) return null;

  const changed = changedFieldCount(fields, schema, node.inputs);
  const summary = changed > 0 ? `${changed} changed` : null;

  return (
    <View>
      <NodeDisclosure
        label="Advanced"
        spoken={summary ? `Advanced, ${summary}` : undefined}
        testID={`node-advanced-${node.id}`}
        open={open}
        onPress={() => setOpen(key, !open)}
      />
      {/* Opens in place: the header stays put while the fields' height grows under it. */}
      <Collapsible open={open}>
        <View style={{ gap: t.node.fieldGap }}>
          <SchemaFieldList node={node} workflowId={workflowId} serverId={serverId} schema={schema} fields={fields} />
        </View>
      </Collapsible>
    </View>
  );
}
