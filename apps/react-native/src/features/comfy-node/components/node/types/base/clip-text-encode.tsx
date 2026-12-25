import { Node } from '@/features/workflow/types';
import BaseNode from '../../common/base-node';
import PromptField from '../../common/prompt-field';

interface CLIPTextEncodeProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

export default function CLIPTextEncode({ node, workflowId }: CLIPTextEncodeProps) {
  return (
    <BaseNode node={node}>
      <PromptField node={node} workflowId={workflowId} inputKey="text" title="Text" />
    </BaseNode>
  );
}
