import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import PromptField from '../../common/prompt-field';

interface TextEncodeQwenImageEditPlusProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function TextEncodeQwenImageEditPlus({ node, workflowId }: TextEncodeQwenImageEditPlusProps) {
  return (
    <BaseNode node={node}>
      <PromptField node={node} workflowId={workflowId} inputKey="prompt" title="Prompt" />
    </BaseNode>
  );
}
