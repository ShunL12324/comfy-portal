import { OptionSelector } from '@/components/common/selectors/option-selector';
import { Copy } from '@/components/ui/design-system/primitives';
import { Input, InputField } from '@/components/ui/input';
import { designTokens as t } from '@/constants/design-tokens';
import { customComboChoice, customComboOptions } from '@/features/comfy-node/utils/custom-combo';
import { comboOptions } from '@/features/comfy-node/utils/schema-inputs';
import { useUpdateInputs } from '@/features/comfy-node/components/node/common/node-form';
import { View } from 'react-native';
import BaseNode from '../../common/base-node';
import { NodeEditorProps } from '../../common/schema-node';
import SubItem from '../../common/sub-item';

/**
 * Core Custom Combo: a choice among options the workflow defines itself
 * (`customComboOptions`), since the server declares none. Without any, the
 * choice is plain text, which the node accepts as it is.
 */
export default function CustomCombo({ node, workflowId }: NodeEditorProps) {
  const updateNodeInputs = useUpdateInputs();
  const choice = node.inputs.choice;
  const options = customComboOptions(node.inputs);
  const current = choice == null ? '' : String(choice);

  const pick = (next: string) =>
    updateNodeInputs(
      workflowId,
      Object.entries(customComboChoice(node.inputs, next)).map(([inputKey, value]) => ({
        nodeId: node.id,
        inputKey,
        value,
      })),
    );

  if (choice === undefined || Array.isArray(choice)) {
    return (
      <BaseNode node={node}>
        <SubItem title="Choice" node={node} dependencies={['choice']}>
          <View />
        </SubItem>
      </BaseNode>
    );
  }

  return (
    <BaseNode node={node}>
      <SubItem title="Choice">
        {options.length > 0 ? (
          <OptionSelector
            value={current}
            onChange={pick}
            options={comboOptions(options, current)}
            title="Choice"
            showSearch={options.length > 8}
          />
        ) : (
          <>
            <Input className="rounded-md bg-surface-raised" size="sm">
              <InputField
                placeholder="Choice"
                value={current}
                onChangeText={pick}
                autoCapitalize="none"
                autoCorrect={false}
              />
            </Input>
            <Copy size="metadata" muted style={{ marginTop: t.node.labelGap }}>
              This workflow lists no options; the text is passed on as it is.
            </Copy>
          </>
        )}
      </SubItem>
    </BaseNode>
  );
}
