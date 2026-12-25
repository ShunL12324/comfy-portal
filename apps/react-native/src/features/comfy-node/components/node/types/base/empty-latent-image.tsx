import { Node } from '@/features/workflow/types';
import { useNodeSchema } from '@/hooks/use-node-schema';
import BaseNode from '../../common/base-node';
import LatentSizeField from '../../common/latent-size-field';
import SchemaField from '../../common/schema-field';
import { CORE_NUMBER_SPECS } from './core-number-specs';

const SPECS = CORE_NUMBER_SPECS.EmptyLatentImage;

interface EmptyLatentImageProps {
  node: Node;
  serverId: string;
  workflowId: string;
}

/** Size presets, the paired width and height fields and the batch size, all on the server's ranges. */
export default function EmptyLatentImage({ node, serverId, workflowId }: EmptyLatentImageProps) {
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
