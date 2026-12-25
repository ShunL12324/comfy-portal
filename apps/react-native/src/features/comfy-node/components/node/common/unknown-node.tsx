import { NativeSwitch } from '@/components/ui/design-system/native-controls';
import { Action, Copy } from '@/components/ui/design-system/primitives';
import { designTokens as t } from '@/constants/design-tokens';
import { extensionInputs } from '@/features/comfy-node/utils/extension-inputs';
import { partitionFields } from '@/features/comfy-node/utils/schema-fields';
import { dynamicComboUpdates } from '@/features/comfy-node/utils/schema-inputs';
import { useNodeSchema } from '@/hooks/use-node-schema';
import * as Linking from 'expo-linking';
import { View } from 'react-native';
import AdvancedSection from './advanced-section';
import BaseNode from './base-node';
import { useUpdateInputs } from './node-form';
import SchemaFieldList from './schema-field-list';
import type { NodeEditorProps } from './schema-node';
import SeedControl from './seed-control';
import SubItem from './sub-item';

export default function UnknownNode({ node, serverId, workflowId }: NodeEditorProps) {
  const schema = useNodeSchema(serverId, node.class_type);
  const write = useUpdateInputs();
  const { fields, readOnly } = extensionInputs(node, schema);
  const { main, advanced } = partitionFields(fields, schema, node.inputs);
  const props = { node, serverId, workflowId, schema };
  const request = () => {
    const title = encodeURIComponent(`Node Support Request: ${node.class_type}`);
    Linking.openURL(
      `https://github.com/ShunL12324/comfy-portal/issues/new?template=node_support.yml&title=${title}&node-type=${encodeURIComponent(node.class_type)}`,
    );
  };
  for (const field of fields) {
    const { inputKey, fallback } = field;
    if (fallback.kind === 'combo' && fallback.children) {
      field.onChange = (next) => {
        if (typeof next !== 'string') return;
        const values = dynamicComboUpdates(node.inputs, inputKey, next, fallback.children);
        write(
          workflowId,
          Object.entries(values).map(([key, value]) => ({ nodeId: node.id, inputKey: key, value })),
        );
      };
    }
  }
  return (
    <BaseNode node={node}>
      {!schema && fields.length > 0 && (
        <>
          <Copy muted size="metadata">
            No server definition. Only simple values can be edited.
          </Copy>
          <View style={{ alignItems: 'flex-start', marginHorizontal: -t.layout.field }}>
            <Action kind="text" label={'Request support for ' + node.class_type} onPress={request}>
              Request support
            </Action>
          </View>
        </>
      )}
      {main.map((field) => {
        const { inputKey: key, fallback, title } = field;
        const value = node.inputs[key];
        if (
          (key === 'seed' || key === 'noise_seed') &&
          Number.isSafeInteger(value) &&
          fallback.kind === 'int' &&
          (fallback.min ?? 0) <= 0 &&
          (fallback.max ?? 1) > 0
        )
          return (
            <SeedControl
              key={key}
              node={node}
              workflowId={workflowId}
              inputKey={key}
              title={title}
              max={fallback.max}
            />
          );
        if (!schema && !field.secure && (value === 'enable' || value === 'disable'))
          return (
            <SubItem
              key={key}
              title={title}
              rightComponent={
                <NativeSwitch
                  label={title}
                  value={value === 'enable'}
                  onValueChange={(next) =>
                    write(workflowId, [{ nodeId: node.id, inputKey: key, value: next ? 'enable' : 'disable' }])
                  }
                />
              }
            />
          );
        return <SchemaFieldList key={key} {...props} fields={[field]} />;
      })}
      <AdvancedSection {...props} fields={advanced} />
      {readOnly.map((label, i) => (
        <SubItem
          key={i}
          title={label}
          rightComponent={
            <Copy muted size="metadata">
              Read only
            </Copy>
          }
        />
      ))}
      {!fields.length && !readOnly.length && (
        <Copy muted size="metadata">
          No editable inputs.
        </Copy>
      )}
    </BaseNode>
  );
}
