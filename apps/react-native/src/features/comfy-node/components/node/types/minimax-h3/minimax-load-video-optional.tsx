import { useUpdateInput } from '@/features/comfy-node/components/node/common/node-form';
import SchemaNode, { NodeEditorProps, SchemaFieldDef } from '../../common/schema-node';
import ServerVideoField from '../../common/server-video-field';

const FIELDS: SchemaFieldDef[] = [
  {
    inputKey: 'max_seconds',
    title: 'Max length (s)',
    fallback: { kind: 'float', min: 0.5, max: 60, step: 0.5, default: 15 },
  },
];

/**
 * Load Video (optional): the video loaders' tile, where `none` (no video) is
 * the empty state, and how much of the file to read.
 */
export default function MiniMaxLoadVideoOptional(props: NodeEditorProps) {
  const { node, serverId, workflowId } = props;
  const updateNodeInput = useUpdateInput();
  return (
    <SchemaNode
      {...props}
      fields={FIELDS}
      header={(schema) =>
        node.inputs.file === undefined ? null : (
          <ServerVideoField
            node={node}
            serverId={serverId}
            workflowId={workflowId}
            schema={schema}
            inputKey="file"
            title="Video"
            emptyValue="none"
            onChange={(filename) => updateNodeInput(workflowId, node.id, 'file', filename)}
          />
        )
      }
    />
  );
}
