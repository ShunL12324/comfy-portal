import { useNodeSchema } from '@/hooks/use-node-schema';
import BaseNode from '../../common/base-node';
import { NodeEditorProps } from '../../common/schema-node';
import SeedControl from '../../common/seed-control';

/** rgthree declares ±2^50, below the app's own seed ceiling. */
const RGTHREE_MAX_SEED = 1125899906842624;

/**
 * rgthree's Seed, with the app's Random / Fixed control (`SEED_INPUTS`): a
 * Random seed gets a new value whenever a run is queued.
 */
export default function RgthreeSeed({ node, serverId, workflowId }: NodeEditorProps) {
  const spec = useNodeSchema(serverId, node.class_type)?.inputs.seed;
  const max = spec?.kind === 'int' && spec.max !== undefined ? spec.max : RGTHREE_MAX_SEED;
  return (
    <BaseNode node={node}>
      <SeedControl node={node} workflowId={workflowId} inputKey="seed" max={max} />
    </BaseNode>
  );
}
