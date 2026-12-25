import { sensitiveInput } from '@/features/workflow/utils/sensitive-input';
import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import PromptField from '../../common/prompt-field';

interface PrimitiveStringMultilineProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function PrimitiveStringMultiline({ node, workflowId }: PrimitiveStringMultilineProps) {
  const inputs = Object.keys(node.inputs).filter(
    (key) => !sensitiveInput.test(key) && typeof node.inputs[key] === 'string',
  );
  return (
    <BaseNode node={node}>
      {inputs.map((key) => (
        <PromptField
          key={key}
          node={node}
          workflowId={workflowId}
          inputKey={key}
          title={key[0].toUpperCase() + key.slice(1)}
        />
      ))}
    </BaseNode>
  );
}
