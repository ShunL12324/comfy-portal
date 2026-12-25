import { Node } from '@/features/workflow/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import BaseNode from '../../common/base-node';
import LatentSizeField from '../../common/latent-size-field';
import SchemaField from '../../common/schema-field';
import { CORE_NUMBER_SPECS } from './core-number-specs';

const SPECS = CORE_NUMBER_SPECS.EmptySD3LatentImage;

interface EmptySD3LatentImageProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

/** Size presets, the paired width and height fields and the batch size, all on the server's ranges. */
export default function EmptySD3LatentImage({ node, serverId, workflowId }: EmptySD3LatentImageProps) {
  const schema = useNodeSchema(serverId, node.class_type);
  return (
    <BaseNode node={node}>
      <LatentSizeField
        node={node}
        serverId={serverId}
        workflowId={workflowId}
        schema={schema}
        fallback={{ width: SPECS.width, height: SPECS.height }}
      />
      <SchemaField
        node={node}
        serverId={serverId}
        workflowId={workflowId}
        schema={schema}
        inputKey="batch_size"
        title="Images"
        fallback={SPECS.batch_size}
      />
    </BaseNode>
  );
}
